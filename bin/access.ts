import { App } from 'aws-cdk-lib'
import { AccessStack } from '../lib/access-stack'

const app = new App()
new AccessStack(app, {
  account: process.env.GEE_ACCESS_ACCOUNT ?? '',
  releaseUser: process.env.GEE_RELEASE_USER ?? '',
  developerUser: process.env.GEE_DEVELOPER_USER ?? '',
  mode: process.env.GEE_ACCESS_MODE ?? '',
  sessionsAfter: process.env.GEE_SESSIONS_AFTER ?? '',
  webStackId: process.env.GEE_WEB_STACK_ID ?? '',
  pageDigest: process.env.GEE_PAGE_SHA256 ?? ''
})
app.synth()
