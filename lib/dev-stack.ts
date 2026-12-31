import { App, CfnOutput, Duration, RemovalPolicy, Stack, Tags } from 'aws-cdk-lib'
import { Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam'
import { Code, Function as LambdaFunction, Runtime } from 'aws-cdk-lib/aws-lambda'
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export interface DevInputs {
  readonly account: string
  readonly jarPath: string
  readonly digest: string
}

export const stackName = 'GeeAgentPipelineDev'
export const region = 'ca-central-1'

/** Only the private, synthetic DEV handler is part of this stack. */
export class DevStack extends Stack {
  constructor(app: App, props: DevInputs) {
    if (!/^\d{12}$/.test(props.account)) throw new Error('Expected an explicit DEV account')
    const hash = createHash('sha256').update(readFileSync(props.jarPath)).digest('hex')
    if (hash !== props.digest) throw new Error('DEV artifact does not match its approved digest')
    super(app, stackName, {
      env: { account: props.account, region },
      description: 'Project Gee synthetic DEV request pipeline'
    })
    Tags.of(this).add('Environment', 'DEV')
    Tags.of(this).add('Project', 'ProjectGee')

    const logGroup = new LogGroup(this, 'AgentDiagnostics', {
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY
    })
    const execution = new Role(this, 'AgentExecution', {
      assumedBy: new ServicePrincipal('lambda.amazonaws.com')
    })
    logGroup.grantWrite(execution)
    const handler = new LambdaFunction(this, 'SyntheticRequest', {
      runtime: Runtime.JAVA_17,
      code: Code.fromAsset(props.jarPath),
      handler: 'com.projectgee.backend.DevHandler::handleRequest',
      role: execution,
      logGroup,
      memorySize: 512,
      timeout: Duration.seconds(15),
      description: 'Synthetic requests only. No live model, patient data or public endpoint.'
    })
    new CfnOutput(this, 'FunctionName', { value: handler.functionName })
    new CfnOutput(this, 'ArtifactDigest', { value: hash })
  }
}
