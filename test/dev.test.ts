import { App } from 'aws-cdk-lib'
import { Match, Template } from 'aws-cdk-lib/assertions'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { DevStack, region } from '../lib/dev-stack'

const directory = mkdtempSync(join(tmpdir(), 'gee cdk '))
after(() => rmSync(directory, { recursive: true, force: true }))
const jarPath = join(directory, 'fixture.jar')
const bytes = Buffer.from('Synthetic asset for template assertions only')
writeFileSync(jarPath, bytes)
const digest = createHash('sha256').update(bytes).digest('hex')
const inputs = { account: '1'.repeat(12), jarPath, digest }

test('rejects an unspecified account and unverified asset before synthesis', () => {
  assert.throws(() => new DevStack(new App(), { ...inputs, account: '' }), /account/)
  assert.throws(() => new DevStack(new App(), { ...inputs, digest: '0'.repeat(64) }), /digest/)
})

test('one private Java 21 handler with bounded logging and no data or inference privileges', () => {
  const stack = new DevStack(new App({ outdir: join(directory, 'assembly') }), inputs)
  assert.equal(stack.region, region)
  const template = Template.fromStack(stack)
  template.resourceCountIs('AWS::Lambda::Function', 1)
  template.hasResourceProperties('AWS::Lambda::Function', {
    Runtime: 'java21', Timeout: 15, MemorySize: 512,
    Code: { S3Bucket: Match.anyValue(), S3Key: Match.anyValue(), ZipFile: Match.absent() },
    Layers: Match.absent(),
    Handler: 'com.projectgee.backend.DevHandler::handleRequest'
  })
  template.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 7 })
  template.hasOutput('ArtifactDigest', { Value: digest })
  for (const type of ['AWS::Lambda::Url', 'AWS::Lambda::Permission', 'AWS::ApiGateway::RestApi',
    'AWS::ApiGatewayV2::Api', 'AWS::DynamoDB::Table', 'AWS::S3::Bucket', 'AWS::Events::Rule']) {
    template.resourceCountIs(type, 0)
  }
  template.resourceCountIs('AWS::IAM::Role', 1)
  for (const role of Object.values(template.findResources('AWS::IAM::Role'))) {
    assert.equal(role.Properties.ManagedPolicyArns, undefined)
    assert.equal(role.Properties.Policies, undefined)
    const trust = role.Properties.AssumeRolePolicyDocument.Statement
    assert.equal(trust.length, 1)
    assert.deepEqual(trust[0].Principal, { Service: 'lambda.amazonaws.com' })
  }
  template.resourceCountIs('AWS::IAM::Policy', 1)
  const allowed = new Set(['logs:CreateLogStream', 'logs:PutLogEvents'])
  for (const policy of Object.values(template.findResources('AWS::IAM::Policy'))) {
    for (const statement of policy.Properties.PolicyDocument.Statement) {
      assert.equal(statement.Effect, 'Allow')
      for (const action of [statement.Action].flat()) assert.ok(allowed.has(action), action)
      assert.ok(JSON.stringify(statement.Resource).includes('AgentDiagnostics'))
    }
  }
})
