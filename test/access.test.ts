import { App } from 'aws-cdk-lib'
import { Template } from 'aws-cdk-lib/assertions'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { AccessStack } from '../lib/access-stack'

const account = '1'.repeat(12)
const inputs = {
  account, developerUser: 'example-viewer', releaseUser: 'example-operator',
  mode: 'users', webStackId: '', pageDigest: ''
}
const stackPrefix = 'arn:aws:cloudformation:ca-central-1:' + account + ':stack/project-gee-'
const release = {
  mode: 'release', pageDigest: 'f'.repeat(64),
  webStackId: stackPrefix + 'com-web/11111111-2222-3333-4444-555555555555'
}
function resources(overrides: Partial<typeof inputs> = {}) {
  const stack = new AccessStack(new App(), { ...inputs, ...overrides })
  assert.equal(stack.stackName, 'project-gee-access')
  assert.equal(stack.region, 'ca-central-1')
  assert.equal(stack.terminationProtection, true)
  return Template.fromStack(stack).toJSON().Resources
}

test('rejects ambiguous identities, partial approval and lookalike production targets', () => {
  for (const bad of [
    { account: '' }, { developerUser: '' }, { releaseUser: 'user/path' },
    { releaseUser: inputs.developerUser.toUpperCase() }, { developerUser: 'x'.repeat(65) },
    { mode: '' }, { mode: 'prod' }, { ...release, mode: 'roles' }, { pageDigest: release.pageDigest },
    { mode: 'release' }, { ...release, pageDigest: '' }, { ...release, pageDigest: '*'.repeat(64) },
    { ...release, pageDigest: 'f'.repeat(63) }, { ...release, webStackId: '' },
    { ...release, webStackId: release.webStackId.replace(account, '2'.repeat(12)) },
    { ...release, webStackId: release.webStackId.replace('ca-central-1', 'us-east-1') },
    { ...release, webStackId: release.webStackId.replace('com-web', 'com-answers') },
    { ...release, webStackId: release.webStackId + '*' }
  ]) assert.throws(() => resources(bad), /Expected|Choose/)
})

test('imports just two retained users and never supplies a login profile or key', () => {
  const retained = { Type: 'AWS::IAM::User', DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' }
  const users = resources()
  assert.deepEqual(users, {
    DeveloperUser: { ...retained, Properties: {
      UserName: inputs.developerUser, Path: '/',
      ManagedPolicyArns: ['arn:aws:iam::aws:policy/IAMUserChangePassword']
    } },
    ReleaseUser: { ...retained, Properties: { UserName: inputs.releaseUser, Path: '/' } }
  })
  for (const mode of [{ mode: 'roles' }, release]) {
    const { DeveloperRole, ReleaseRole, ...unchanged } = resources(mode)
    assert.deepEqual(unchanged, users)
    assert.ok(DeveloperRole && ReleaseRole)
  }
})

const inspect = {
  Sid: 'InspectStages', Effect: 'Allow',
  Action: ['cloudformation:DescribeStacks', 'cloudformation:DescribeStackEvents'],
  Resource: [stackPrefix + 'web-alpha/*', stackPrefix + 'web-gamma/*']
}

test('each role trusts exactly its own user with MFA and lasts at most one hour', () => {
  const roles = resources({ mode: 'roles' })
  for (const [id, user, name] of [
    ['DeveloperRole', 'DeveloperUser', 'project-gee-stage-viewer'],
    ['ReleaseRole', 'ReleaseUser', 'project-gee-release']
  ] as const) {
    assert.equal(roles[id].Type, 'AWS::IAM::Role')
    const { Policies, ...props } = roles[id].Properties
    assert.equal(Policies.length, 1)
    assert.deepEqual(props, {
      RoleName: name, MaxSessionDuration: 3600,
      ...(id === 'ReleaseRole' ? {
        ManagedPolicyArns: ['arn:aws:iam::aws:policy/SignInLocalDevelopmentAccess']
      } : {}),
      AssumeRolePolicyDocument: { Version: '2012-10-17', Statement: [{
        Effect: 'Allow', Action: 'sts:AssumeRole', Principal: { AWS: { 'Fn::GetAtt': [user, 'Arn'] } },
        Condition: { Bool: { 'aws:MultiFactorAuthPresent': 'true' } }
      }] }
    })
  }
  assert.deepEqual(roles.DeveloperRole.Properties.Policies[0].PolicyDocument,
    { Version: '2012-10-17', Statement: [inspect] })
})

test('operator can read and conditionally create only four release assets per private stage', () => {
  const { ReleaseRole } = resources({ mode: 'roles' })
  const paths = ['alpha', 'gamma'].flatMap(stage =>
    ['gee-com.html', 'index.html', 'style.css', 'Project-G.svg'].map(name =>
      'arn:aws:s3:::project-gee-web-' + account + '-' + stage + '/releases/' +
      '?'.repeat(40) + '/' + '?'.repeat(64) + '/' + name))
  const scope = { 's3:ResourceAccount': account, 'aws:RequestedRegion': 'ca-central-1' }
  assert.deepEqual(ReleaseRole.Properties.Policies[0].PolicyDocument, {
    Version: '2012-10-17',
    Statement: [
      inspect,
      { Sid: 'VerifyStage', Effect: 'Allow', Action: 's3:GetObject', Resource: paths,
        Condition: { StringEquals: scope } },
      { Sid: 'StageOnce', Effect: 'Allow', Action: 's3:PutObject', Resource: paths,
        Condition: { StringEquals: { ...scope, 's3:x-amz-server-side-encryption': 'AES256' },
          Null: { 's3:if-none-match': 'false' } } }
    ]
  })
})

test('production adds only inspection and execution of one named change on the pinned stack', () => {
  const promoted = resources(release)
  const statements = promoted.ReleaseRole.Properties.Policies[0].PolicyDocument.Statement
  assert.deepEqual(statements.splice(3), [
    { Sid: 'InspectWebsite', Effect: 'Allow', Action: inspect.Action, Resource: release.webStackId },
    { Sid: 'ExecuteReviewedPage', Effect: 'Allow', Resource: release.webStackId,
      Action: ['cloudformation:DescribeChangeSet', 'cloudformation:ExecuteChangeSet'],
      Condition: { StringEquals: { 'cloudformation:ChangeSetName': 'gee-page-' + release.pageDigest } } }
  ])
  assert.deepEqual(promoted, resources({ mode: 'roles' }))
})
