import { App } from 'aws-cdk-lib'
import { DevStack } from '../lib/dev-stack'

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error('Missing ' + name)
  return value
}

const app = new App()
new DevStack(app, {
  account: required('GEE_DEV_ACCOUNT'),
  jarPath: required('GEE_AGENT_JAR'),
  digest: required('GEE_AGENT_SHA256')
})
app.synth()
