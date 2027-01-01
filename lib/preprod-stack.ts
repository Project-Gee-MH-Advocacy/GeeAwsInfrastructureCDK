import { App, BootstraplessSynthesizer, CfnOutput, Duration, IStackSynthesizer, Stack, Tags } from 'aws-cdk-lib'
import { EndpointType, HttpIntegration, PassthroughBehavior, RestApi, SecurityPolicy } from 'aws-cdk-lib/aws-apigateway'
import { Certificate } from 'aws-cdk-lib/aws-certificatemanager'

const region = 'ca-central-1'
const host = 'preprod.projectgee.com'
const paths = ['/', '/landing', '/get-help', '/my-story', '/rights', '/rights/data-sources',
  '/rights/privacy', '/rights/why-gee', '/rights/how-it-works', '/robots.txt']

// Preserve the per-response CSP nonce and snapshot ID. Never relay cookies or redirects.
// REST integration lookups match the exact casing of Gamma's HTTP/1.1 headers.
const headers = ['content-security-policy', 'X-Gee-Snapshot', 'Permissions-Policy',
  'referrer-policy', 'strict-transport-security', 'x-content-type-options', 'x-frame-options']
const responseHeaders = Object.fromEntries(headers.map(name =>
  ['method.response.header.' + name.toLowerCase(), 'integration.response.header.' + name]))

/** A second address for the read-only Gamma snapshot, independent of DEV and production. */
export class PreprodStack extends Stack {
  constructor(app: App, account: string, certificateArn: string) {
    if (!/^\d{12}$/.test(account)) throw new Error('Expected a 12-digit preprod account')
    if (certificateArn !== 'PREFLIGHT' && !new RegExp(
      '^arn:aws:acm:' + region + ':' + account + ':certificate/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    ).test(certificateArn)) throw new Error('Expected a regional certificate in the preprod account')
    super(app, 'project-gee-com-preprod', {
      env: { account, region },
      // CDK types disagree on the absent bootstrap qualifier under exactOptionalPropertyTypes.
      synthesizer: new BootstraplessSynthesizer() as IStackSynthesizer,
      description: 'Read-only Project Gee testing and staging address for the public Gamma snapshot'
    })
    Tags.of(this).add('Project', 'ProjectGee')
    Tags.of(this).add('Environment', 'preprod')
    const api = new RestApi(this, 'Preview', {
      restApiName: this.stackName,
      endpointTypes: [EndpointType.REGIONAL],
      disableExecuteApiEndpoint: true,
      cloudWatchRole: false,
      deployOptions: { stageName: 'preprod', throttlingRateLimit: 5, throttlingBurstLimit: 12 }
    })
    for (const path of paths) {
      const resource = path === '/' ? api.root : api.root.resourceForPath(path)
      const responseParameters = {
        ...responseHeaders,
        'method.response.header.Content-Type': path === '/robots.txt'
          ? "'text/plain; charset=utf-8'" : "'text/html; charset=utf-8'",
        'method.response.header.cache-control': "'no-store'",
        'method.response.header.x-robots-tag': "'noindex, nofollow, noarchive, nosnippet'",
        'method.response.header.x-gee-environment': "'preprod'"
      }
      for (const method of ['GET', 'HEAD']) {
        // A fixed origin and path per method. No client query, header or body mappings.
        const integration = new HttpIntegration('https://gamma.projectgee.com' + path, {
          httpMethod: method, proxy: false,
          options: {
            timeout: Duration.seconds(15),
            passthroughBehavior: PassthroughBehavior.NEVER,
            requestTemplates: { 'application/json': '#set($discard = "")' },
            integrationResponses: [
              { statusCode: '200', selectionPattern: '200', responseParameters },
              { statusCode: '502', responseTemplates: { 'application/json': 'Preview unavailable.' } }
            ]
          }
        })
        resource.addMethod(method, integration, {
          methodResponses: [
            { statusCode: '200', responseParameters: Object.fromEntries(
              Object.keys(responseParameters).map(name => [name, true])) },
            { statusCode: '502' }
          ]
        })
      }
    }
    new CfnOutput(this, 'PreviewApi', { value: api.restApiId })
    // Until DNS validation finishes the API can only be tested through the AWS control plane.
    if (certificateArn !== 'PREFLIGHT') {
      const domain = api.addDomainName('Host', {
        domainName: host, endpointType: EndpointType.REGIONAL, securityPolicy: SecurityPolicy.TLS_1_2,
        certificate: Certificate.fromCertificateArn(this, 'Certificate', certificateArn)
      })
      new CfnOutput(this, 'PreviewTarget', { value: domain.domainNameAliasDomainName })
    }
  }
}
