import { App, BootstraplessSynthesizer, IStackSynthesizer, RemovalPolicy, Stack } from 'aws-cdk-lib'
import { CfnRole, CfnUser } from 'aws-cdk-lib/aws-iam'

const region = 'ca-central-1'
const stages = ['alpha', 'gamma']
const version = '2012-10-17'

interface AccessInputs {
  readonly account: string
  readonly developerUser: string
  readonly releaseUser: string
  readonly mode: string
  readonly sessionsAfter: string
  readonly webStackId: string
  readonly pageDigest: string
}

function validate(input: AccessInputs) {
  const { account, developerUser, releaseUser, mode, sessionsAfter, webStackId, pageDigest } = input
  if (!/^\d{12}$/.test(account)) throw new Error('Expected a 12-digit account')
  const names = [developerUser, releaseUser]
  if (names.some(name => !/^[\w+=,.@-]{1,64}$/.test(name)) ||
      developerUser.toLowerCase() === releaseUser.toLowerCase()) {
    throw new Error('Expected two distinct IAM user names')
  }
  if (mode === 'release') {
    const prefix = 'arn:aws:cloudformation:' + region + ':' + account + ':stack/project-gee-com-web/'
    if (!webStackId.startsWith(prefix) ||
        !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(webStackId.slice(prefix.length)) ||
        !/^[a-f0-9]{64}$/.test(pageDigest)) {
      throw new Error('Expected the exact website stack ID and reviewed page SHA-256')
    }
  } else if (!['users', 'roles'].includes(mode) || webStackId || pageDigest) {
    throw new Error('Choose users, roles or release. Only release accepts a production target')
  }
  if (mode === 'users') {
    if (sessionsAfter) throw new Error('Import users without a session cutoff')
    return
  }
  // Fail closed on missing dates, local time and normalized dates such as February 30.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(sessionsAfter) ||
      !Number.isFinite(Date.parse(sessionsAfter)) ||
      new Date(sessionsAfter).toISOString() !== sessionsAfter.replace('Z', '.000Z')) {
    throw new Error('Expected a UTC session cutoff in YYYY-MM-DDTHH:mm:ssZ format')
  }
}

/** Adopt existing users before adding roles. Never issue passwords or keys here. */
export class AccessStack extends Stack {
  constructor(app: App, input: AccessInputs) {
    validate(input)
    const { account, developerUser, releaseUser, mode, webStackId, pageDigest } = input
    super(app, 'project-gee-access', {
      env: { account, region }, terminationProtection: true,
      synthesizer: new BootstraplessSynthesizer() as IStackSynthesizer
    })
    const developer = new CfnUser(this, 'DeveloperUser', {
      userName: developerUser, path: '/',
      managedPolicyArns: ['arn:aws:iam::aws:policy/IAMUserChangePassword']
    })
    const operator = new CfnUser(this, 'ReleaseUser', { userName: releaseUser, path: '/' })
    for (const user of [developer, operator]) user.applyRemovalPolicy(RemovalPolicy.RETAIN)
    if (mode === 'users') return

    const trust = (user: CfnUser) => ({
      Version: version,
      Statement: [{
        Effect: 'Allow', Action: 'sts:AssumeRole', Principal: { AWS: user.attrArn },
        // A direct request with a long-lived key has no TokenIssueTime.
        Condition: {
          Bool: { 'aws:SecureTransport': 'true' },
          DateGreaterThan: { 'aws:TokenIssueTime': input.sessionsAfter }
        }
      }]
    })
    const inspect = {
      Sid: 'InspectStages', Effect: 'Allow', Action: ['cloudformation:DescribeStacks',
        'cloudformation:DescribeStackEvents'],
      Resource: stages.map(stage =>
        'arn:aws:cloudformation:' + region + ':' + account + ':stack/project-gee-web-' + stage + '/*')
    }
    new CfnRole(this, 'DeveloperRole', {
      roleName: 'project-gee-stage-viewer', maxSessionDuration: 3600,
      assumeRolePolicyDocument: trust(developer),
      policies: [{ policyName: 'StageStatus', policyDocument: { Version: version, Statement: [inspect] } }]
    })

    // Match the four private release objects and the two fixed-width path segments.
    const objects = stages.flatMap(stage => {
      const prefix = 'arn:aws:s3:::project-gee-web-' + account + '-' + stage +
        '/releases/' + '?'.repeat(40) + '/' + '?'.repeat(64) + '/'
      return ['gee-com.html', 'index.html', 'style.css', 'Project-G.svg'].map(file => prefix + file)
    })
    const stageConditions = { 's3:ResourceAccount': account, 'aws:RequestedRegion': region }
    // Only a separate reviewer can prepare a change set or select its execution role.
    const promotion = mode === 'release' ? [{
      Sid: 'InspectWebsite', Effect: 'Allow', Action: inspect.Action, Resource: webStackId
    }, {
      Sid: 'ExecuteReviewedPage', Effect: 'Allow', Resource: webStackId,
      Action: ['cloudformation:DescribeChangeSet', 'cloudformation:ExecuteChangeSet'],
      Condition: { StringEquals: { 'cloudformation:ChangeSetName': 'gee-page-' + pageDigest } }
    }] : []
    new CfnRole(this, 'ReleaseRole', {
      roleName: 'project-gee-release', maxSessionDuration: 3600,
      assumeRolePolicyDocument: trust(operator),
      managedPolicyArns: ['arn:aws:iam::aws:policy/SignInLocalDevelopmentAccess'],
      policies: [{ policyName: 'WebsiteRelease', policyDocument: {
        Version: version,
        Statement: [
          inspect,
          { Sid: 'VerifyStage', Effect: 'Allow', Action: 's3:GetObject', Resource: objects,
            Condition: { StringEquals: stageConditions } },
          { Sid: 'StageOnce', Effect: 'Allow', Action: 's3:PutObject', Resource: objects,
            Condition: {
              StringEquals: { ...stageConditions, 's3:x-amz-server-side-encryption': 'AES256' },
              // S3 accepts only the create-if-absent value for this header on PutObject.
              Null: { 's3:if-none-match': 'false' }
            } },
          ...promotion
        ]
      } }]
    })
  }
}
