import { App } from 'aws-cdk-lib'
import { Template } from 'aws-cdk-lib/assertions'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PreprodStack } from '../lib/preprod-stack'

const account = '1'.repeat(12)
const cert = 'arn:aws:acm:ca-central-1:' + account + ':certificate/11111111-1111-1111-1111-111111111111'

test('requires an account and an explicit preflight or same-account regional certificate', () => {
  assert.throws(() => new PreprodStack(new App(), '', 'PREFLIGHT'), /account/)
  for (const bad of ['', 'example', cert.replace(account, '2'.repeat(12)), cert.replace('ca-central-1', 'us-east-1')]) {
    assert.throws(() => new PreprodStack(new App(), account, bad), /certificate/)
  }
})

test('adds only the Preprod domain and mapping after the isolated preflight', () => {
  const before = Template.fromStack(new PreprodStack(new App(), account, 'PREFLIGHT'))
  const stack = new PreprodStack(new App(), account, cert)
  assert.equal(stack.region, 'ca-central-1')
  const after = Template.fromStack(stack)
  const host = 'AWS::ApiGateway::DomainName'
  const mapping = 'AWS::ApiGateway::BasePathMapping'
  for (const type of [host, mapping]) {
    before.resourceCountIs(type, 0)
    after.resourceCountIs(type, 1)
  }
  after.hasResourceProperties(host, {
    DomainName: 'preprod.projectgee.com', RegionalCertificateArn: cert,
    EndpointConfiguration: { Types: ['REGIONAL'] }, SecurityPolicy: 'TLS_1_2'
  })
  const resources = after.toJSON().Resources
  for (const id of Object.keys(resources)) {
    if ([host, mapping].includes(resources[id].Type)) delete resources[id]
  }
  assert.deepEqual(resources, before.toJSON().Resources)
  for (const resource of Object.values(before.toJSON().Resources) as { Type: string }[]) {
    assert.match(resource.Type, /^AWS::ApiGateway::(RestApi|Stage|Deployment|Resource|Method)$/)
  }
  before.hasResourceProperties('AWS::ApiGateway::RestApi', {
    DisableExecuteApiEndpoint: true, EndpointConfiguration: { Types: ['REGIONAL'] }
  })
  before.hasResourceProperties('AWS::ApiGateway::Stage', {
    StageName: 'preprod', MethodSettings: [{
      DataTraceEnabled: false, ThrottlingBurstLimit: 12, ThrottlingRateLimit: 5
    }]
  })
})

test('only reads known Gamma pages, with no input forwarding or error promotion', () => {
  const template = Template.fromStack(new PreprodStack(new App(), account, cert))
  const paths = ['/', '/landing', '/get-help', '/my-story', '/rights', '/rights/data-sources',
    '/rights/privacy', '/rights/why-gee', '/rights/how-it-works', '/robots.txt']
  const expected = new Set(paths.flatMap(path => ['GET ' + path, 'HEAD ' + path]))
  const resources = template.findResources('AWS::ApiGateway::Resource')
  function pathOf(id?: string): string {
    if (!id) return ''
    const resource = resources[id]!.Properties
    return pathOf(resource.ParentId.Ref) + '/' + resource.PathPart
  }
  for (const { Properties: method } of Object.values(template.findResources('AWS::ApiGateway::Method'))) {
    const path = pathOf(method.ResourceId.Ref) || '/'
    assert.ok(expected.delete(method.HttpMethod + ' ' + path))
    const target = method.Integration
    assert.equal(target.Uri, 'https://gamma.projectgee.com' + path)
    assert.equal(target.Type, 'HTTP')
    assert.equal(target.IntegrationHttpMethod, method.HttpMethod)
    assert.equal(target.RequestParameters, undefined)
    assert.deepEqual(target.RequestTemplates, { 'application/json': '#set($discard = "")' })
    assert.equal(target.PassthroughBehavior, 'NEVER')
    const [success, failure] = target.IntegrationResponses
    assert.equal(success.SelectionPattern, '200')
    assert.equal(success.StatusCode, '200')
    assert.equal(failure.StatusCode, '502')
    assert.equal(failure.SelectionPattern, undefined)
    const headers = success.ResponseParameters
    assert.equal(headers['method.response.header.cache-control'], "'no-store'")
    assert.match(headers['method.response.header.x-robots-tag'], /noindex/)
    assert.equal(headers['method.response.header.content-security-policy'], 'integration.response.header.content-security-policy')
    // TestInvokeMethod returned a second, default JSON Content-Type with a lower-case mapping.
    assert.deepEqual(Object.keys(headers).filter(key => key.toLowerCase().endsWith('.content-type')),
      ['method.response.header.Content-Type'])
    assert.equal(headers['method.response.header.Content-Type'], path === '/robots.txt'
      ? "'text/plain; charset=utf-8'" : "'text/html; charset=utf-8'")
    assert.equal(headers['method.response.header.x-gee-snapshot'], 'integration.response.header.X-Gee-Snapshot')
    assert.equal(headers['method.response.header.permissions-policy'], 'integration.response.header.Permissions-Policy')
    assert.doesNotMatch(JSON.stringify(headers), /cookie|location/i)
  }
  assert.equal(expected.size, 0)
})
