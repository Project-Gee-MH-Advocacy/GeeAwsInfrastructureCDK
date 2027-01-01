import { App } from 'aws-cdk-lib'
import { PreprodStack } from '../lib/preprod-stack'

const app = new App()
new PreprodStack(app, process.env.GEE_PREPROD_ACCOUNT ?? '', process.env.GEE_PREPROD_CERTIFICATE ?? '')
app.synth()
