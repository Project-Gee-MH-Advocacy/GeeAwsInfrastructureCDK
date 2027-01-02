# GeeAwsInfrastructureCDK

[ProjectGee.com](https://projectgee.com/) · [How Gee works](https://projectgee.com/rights/how-it-works) · [Technical documentation](https://github.com/Project-Gee-MH-Advocacy/GeeTechnicalDocumentation#readme) · [DEV architecture](https://github.com/Project-Gee-MH-Advocacy/GeeTechnicalDocumentation/blob/main/documentation/examples/GeeAwsInfrastructureCDK.md)

Build **GeeAgentPipelineDev** from a tested Java 21 archive using AWS CDK and TypeScript.
This private Lambda in Canada Central runs fictional scenarios through authenticated invocations.
It has no website endpoint, live model call or patient data store.

[Deployment path](#1-deployment-path) · [Verify locally](#2-verify-locally) ·
[Deploy to DEV](#3-deploy-to-dev) · [Recover a failed change](#4-recover-a-failed-change) ·
[Preprod](#5-preprod) · [Release access](#6-release-access)

> **Local verification** · After [installing dependencies](#2-verify-locally), run `npm test` and `sh scripts/test-dev.sh`. Neither command deploys.
>
> GitHub Actions is paused. Record the revision, commands and results in your review.
> Keep Actions disabled until the owner explicitly resumes it.

## 1. Deployment path

The [verification workflow](.github/workflows/cdk.yml) describes local template and operator checks.
It has no deployment step. The nine DEV invocations below exercise a deployed function. The
[17-request Java contract](https://github.com/Project-Gee-MH-Advocacy/GeeTestingPlatform/tree/main/agent)
runs separately against a local adapter.

```mermaid
flowchart TD
    accTitle: Validate and deploy the isolated DEV pipeline
    accDescr: An operator checks a tested JAR and DEV identity before a CDK diff and deployment. Smoke tests check the deployed bytes and contract.
    R["GeeRpcFormat v1"] --> L["GeeAgentBusinessLogicImpl"]
    L --> A["Private agent.jar"]
    T["Handler and telemetry"] --> A
    A --> B{"Digest matches?"}
    B -->|Yes| C{"DEV identity matches?"}
    B -->|No| H["Stop before deployment"]
    C -->|No| H
    C -->|Yes| D["Review template diff"]
    D --> E["Deploy private Lambda"]
    E --> F{"Runtime and digest match?"}
    F -->|Yes| G["Check nine synthetic responses"]
    F -->|No| I["Stop and inspect stack events"]
```

[DevStack](lib/dev-stack.ts) creates one Java 21 function with 512 MiB and a 15-second timeout.
The application limits the synthetic request itself to three seconds. Its execution role writes only to
the stack log group. Logs expire after seven days. Stack deletion removes the group.
The function has no URL, API Gateway, schedule, model permission or grant to read the prior application.

### Choose the deployment artifact

The [private DEV build](https://github.com/Project-Gee-MH-Advocacy/GeeTechnicalDocumentation#java-development-stack) produces three Java 21 archives. Only **`agent.jar`** includes the Lambda entry point.

- **Artifact** — `GeeRpcFormat.jar`
  - **What it proves** — The 20 v1 schemas and validator can be built in isolation.
- **Artifact** — `GeeAgentBusinessLogicImpl.jar`
  - **What it proves** — The prompt, orchestration and evidence checks work without Lambda.
- **Artifact** — `agent.jar`
  - **What it proves** — The handler, counters and tested libraries can run together. Use this file for the stack.

Record the backend commit, the CDK commit and the SHA-256 digest of the combined JAR together.
If the digest differs, stop and compare the selected file with the reviewed build. A ZIP digest cannot
identify the JAR inside it. Keep archives, cloud assemblies, account configuration and credentials out of Git.

The stack stages the JAR with the CDK bootstrap assets of the selected environment.
Building and testing a template performs no deployment. AWS deployment and invocations can incur charges.

## 2. Verify locally

Use a JDK 21 installation with `java` and `javac` on your path, a POSIX shell, jq, Node.js 24 and npm.
Run from the repository root.

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm test
sh scripts/test-dev.sh
```

The [template tests](test/dev.test.ts) synthesize a disposable fixture and check the handler, role, logs and
absent public routes. The [Java operator tests](test/DevTest.java) replace AWS, CDK and npm with local fixtures.
They check the exact request sequence and simulate identity mismatch, runtime or digest drift and failed deployment.
They also reject leaked answer text, the wrong outcome, an unexpected invocation status, a missing reply
and acceptance of a malformed request. Neither test calls a live AWS service.
Use a separate directory per concurrent build. A fresh npm cache requires registry access.

Keep operator logic and its tests in Java 21. The two shell launchers locate the project, preserve relative
archive paths and run the JDK. TypeScript defines the CDK stack and its template assertions.
The [operator](scripts/Dev.java) hashes a private copy of the JAR with the JDK and uses jq to verify
the exact JSON response for each scenario. Neither the checks nor deployment require Python.

## 3. Deploy to DEV

An authorized operator needs an existing, bootstrapped DEV account, AWS CLI v2 and the
`project-g-dev` profile. Obtain the expected account independently from the DEV account owner.
Set `GEE_DEV_ACCOUNT` to that account, `GEE_AGENT_JAR` to the tested private artifact and `GEE_AGENT_SHA256`
to its approved lowercase digest. Use the same artifact throughout. Never fill in the expected digest
from an unverified download.

```bash
sh scripts/dev.sh synth
sh scripts/dev.sh diff
```

Synthesis disables lookups and credential discovery. The connected commands reject conflicting profiles,
credential overrides, a different account or region and changed artifact bytes. Review the template diff,
especially IAM grants, replacements, public reachability and log retention.
The [operator wrapper](scripts/dev.sh) does not bootstrap an account or accept an alternate stack name.

After the diff is approved, run `sh scripts/dev.sh deploy`. CDK requests confirmation for changes.
The wrapper verifies the deployed Lambda uses `java21` and the approved JAR digest before invoking eight named scenarios and one malformed request.
Use `sh scripts/dev.sh smoke` to repeat all nine invocations against an existing DEV stack.
Each invocation must return status 200 with no function error. Only the ready case may return answer fields.

- **Request** — `map`
  - **Expected response** — `ready`, exact answer and follow-up question, one guide citation and 100% coverage
- **Request** — `unsupported`, `missing`, `stale`, `unsafe`
  - **Expected response** — Only `{"outcome":"unavailable"}`
- **Request** — `cancel`
  - **Expected response** — Only `{"outcome":"cancelled"}`
- **Request** — `timeout`
  - **Expected response** — Only `{"outcome":"timed_out"}`
- **Request** — `interrupted`
  - **Expected response** — Only `{"outcome":"interrupted"}`
- **Request** — `{"scenario":"map","extra":true}`
  - **Expected response** — Only `{"outcome":"unavailable"}`

The wrapper stops at the first failure and prints the scenario name without the response body.
An unavailable outcome is expected for the malformed request even though the map scenario itself is valid.

## 4. Recover a failed change

On account, runtime or digest mismatch, stop and inspect the profile and build record. On a failed deployment,
inspect CloudFormation events and wait for rollback to finish. A failed smoke test after a successful update
does not roll the function back automatically. Restore the last verified CDK revision and matching archive,
review the diff, deploy and repeat smoke verification. For a first deployment, keep the stack isolated
and inspect the failure before retrying. Never redirect production traffic here.

When changing the handler or a supported scenario, update the template assertions, smoke test and
[consumer contract](https://github.com/Project-Gee-MH-Advocacy/GeeTestingPlatform/tree/main/agent)
together. Report errors using synthetic cases and the failing step only.

## 5. Preprod

### Alpha and Gamma preview sites

The two regional names `preprod-alpha.projectgee.com` and `preprod-gamma.projectgee.com` each
map to the corresponding HTTP API's `$default` stage. Use each new domain's own regional DNS
target. Keep both certificate validation CNAMEs for renewal. Neither host accepts the other
environment's requests. Only these new hosts start tab titles with [ALPHA] or [GAMMA],
including when page scripts change the title as a panel opens or closes.
Their 🧪 Pre-production banner shows the stage badge, “Deployed on” with the UTC release
time, “Commit hash” with the first eight characters of the renderer commit, and “Preview for
Testing”. The badges use darker shades of Alpha's yellow and Gamma's orange. The original
hosts keep their colors and sample data notice. The `x-gee-snapshot` header identifies the pinned HTML.
Keep the original Alpha testing notice in place before applying this change to Alpha.

Run `npm test` on a clean, reviewed checkout. For each preview stack, pass its original YAML
from `aws cloudformation get-template --template-stage Original --query TemplateBody --output json`
to `node dist/bin/preview.js "$(git rev-parse HEAD)" "$(date -u +%Y-%m-%dT%H:%MZ)"` on
standard input when starting that release. Reuse this UTC minute for retries. Review the resulting
YAML against that stack's original. Preserve all existing parameters. Only the Web function's
code and its design notes should change. Check Alpha before Gamma. Verify each banner,
the unchanged snapshot and rejection of other hosts. Restore the original template
with the same parameters to roll back.

### Single Preprod address

The separate [Preprod stack](lib/preprod-stack.ts) gives testers one address, **preprod.projectgee.com**.
It reads the existing public Gamma snapshot in Canada Central. The Gamma staging banner stays visible.
Use fictional details only. This is a public preview once connected. Requests can incur AWS charges.

The regional REST API serves only GET and HEAD for ten fixed paths. Each points to the same path on
gamma.projectgee.com. The integration discards the request body and maps no client headers or query
parameters. It keeps the snapshot ID, security policy and page nonce together. Unknown paths, live
chat, visitor counts and admin routes have no integration. The stack creates no roles or DNS records.

1. Run the local checks in section 2. Confirm the target AWS account and set `GEE_PREPROD_ACCOUNT`
   to its 12 digits. Keep the DEV launcher and the release workflows separate.
2. For a new stack only, set `GEE_PREPROD_CERTIFICATE=PREFLIGHT`. This omits the domain and disables
   the default URL. Never use this setting to update a connected site. It would remove the mapping.
3. Generate and review the template. Use a clean output directory for each run.

```bash
npm run build
CDK_OUTDIR=cdk.out node dist/bin/preprod.js
jq -c . cdk.out/project-gee-com-preprod.template.json > cdk.out/preprod.json
aws cloudformation validate-template --region ca-central-1 --template-body file://cdk.out/preprod.json
```

4. Review a CloudFormation change set for `project-gee-com-preprod` in `ca-central-1`. The first
   change adds only API Gateway resources. After applying it, use the `PreviewApi` output and API
   Gateway TestInvokeMethod for the home page, rights and robots.txt. Check the page nonce against
   its content security policy. Verify one HTML Content-Type on pages and plain text on robots.txt.
   Compare the snapshot and permissions policy with Gamma. REST mappings use the exact header
   names sent over HTTP/1.1. Stop on unexpected routes, redirects, missing headers or errors.
5. Request a DNS-validated regional ACM certificate for the exact Preprod name. Keep the validation
   CNAME for renewal. Once ACM reports ISSUED, set `GEE_PREPROD_CERTIFICATE` to its ARN and repeat
   step 3. Review the update for only a regional domain and base path mapping. After it succeeds,
   add the `preprod` CNAME at the DNS provider using the `PreviewTarget` output.
6. Check HTTPS, the Gamma banner, `x-gee-environment: preprod`, matching snapshot IDs, no-store,
   noindex and blocked POSTs. If a check fails, withdraw only the new traffic CNAME and verify
   that it stops resolving before removing a target. Preserve the validation record and all other hosts.

### Alpha testing notice

Only `alpha.projectgee.com` shows **Preproduction | Alpha | For Testing Only**.
Keep the fictional details warning and the separate labels for other hosts.
After `npm test`, pass the Alpha stack's original YAML as a JSON string to
`node dist/bin/alpha-banner.js` on standard input. Review the output against the
original. Only the Web renderer should change. Keep all stack parameters, routes
and the pinned snapshot. Check all nine pages and the robots file. To roll back,
restore the previous template with the same parameters.

## 6. Release access

The separate [access stack](lib/access-stack.ts) in Canada Central defines two IAM users and
two roles. Each role trusts one user and limits sessions to one hour. The role trusts
do not require MFA. They require HTTPS and temporary credentials issued strictly after
the administrator's cutoff. Direct requests signed with long-term keys lack
[`aws:TokenIssueTime`](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-keys.html#condition-keys-tokenissuetime).
Anyone who knows a current password could start a new session. Protect the password.
Account and organisation sign-in rules still apply.
Keep real names, account details, resource mappings and cloud assemblies out of Git.
Never supply passwords, MFA seeds or access keys to the [CDK app](bin/access.ts).

| Mode | Resources | Access |
| --- | --- | --- |
| `users` | Two retained users | Import only |
| `roles` | Users and roles | Private stages |
| `release` | Same resources | One named change set |

The developer can switch to `project-gee-stage-viewer` to inspect the two private stage stacks.
The operator can switch to `project-gee-release` for temporary CLI access and those same checks.
The operator can also read and create four release files per private Alpha and Gamma package.
Writes require AES256 and a create-only precondition. The key patterns check segment lengths.
The packager must still check hexadecimal values and compare the bytes.
Neither role can grant access, create change sets, pass service roles or edit a live bucket.

### Check the import

After section 2, run this offline example with fictional values. The [tests](test/access.test.ts)
also cover both role configurations.

```bash
GEE_ACCESS_ACCOUNT=111111111111 GEE_DEVELOPER_USER=sample-developer GEE_RELEASE_USER=sample-operator \
  GEE_ACCESS_MODE=users node_modules/.bin/cdk synth project-gee-access --app 'node dist/bin/access.js' \
  --strict --no-lookups --no-version-reporting --no-path-metadata --json
```

1. Use an authorised non-root administrator. Check the account and region.
   [Reset exposed passwords and revoke active console sessions](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_passwords_admin-change-user.html).
   Record a UTC time after both resets and revocations. Verify keys, groups, permissions
   boundaries, policies and stack ownership. Preserve the deny policies AWS adds for revocation.
   The developer keeps IAMUserChangePassword. The operator has no attached managed policies.
   Both users have path `/`. Stop on any unexpected access.
2. Set the three identity inputs to verified values and keep that mapping fixed. Repeat
   synthesis in `users` mode. Expect exactly two retained users. Use
   [CDK import](https://docs.aws.amazon.com/cdk/v2/guide/ref-cli-cmd-import.html) with the reviewed
   assembly and `--no-execute`. Map DeveloperUser and ReleaseUser by UserName. Approve only two
   imports. Stop on creation, replacement or deletion. Verify termination protection, drift
   and an empty diff after import.
3. Set `GEE_ACCESS_MODE=roles` and set `GEE_SESSIONS_AFTER` to the recorded UTC time
   (`YYYY-MM-DDTHH:mm:ssZ`). Keep this value for the release. CDK checks the format.
   The administrator must verify the resets and the timestamp. Repeat synthesis and review
   the CDK diff. Expect only two new roles. Validate resolved policies with IAM Access Analyzer
   and review managed policy versions.
4. Sign in again after the cutoff. Verify each user can switch only to their own role.
   Check that earlier sessions are denied. Moving the cutoff forward blocks new switches
   from older sessions. [Revoke existing role sessions](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_temp_control-access_disable-perms.html)
   separately if needed.

### Limit production access

Keep `roles` mode until the same package passes Alpha and Gamma, alerts reach the operator,
and the approved page and recovery objects are in the versioned production bucket.
An independent reviewer prepares the change set with a separately approved, limited
CloudFormation execution role. Stop if that role is missing. A service role affects
[future stack operations](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-iam-servicerole.html).

Use `GEE_ACCESS_MODE=release` with the full `GEE_WEB_STACK_ID` of `project-gee-com-web` and the
reviewed lowercase page digest in `GEE_PAGE_SHA256`. Added grants inspect that stack and describe
or execute `gee-page-<digest>`. Names can be reused. Verify the exact change set ID, role, object
bytes, PageKey and current stack state. Require only the reader replacement and handler update.
Stop on any competing release. Check both hosts, both readers and two scheduled health checks.

Clear both production inputs and review a return to `roles` to withdraw promotion access.
For recovery, repeat the checks with the safe fallback page and its own digest.
To retire the roles, revoke sessions, clear `GEE_SESSIONS_AFTER` and review a return
to `users`. Retain both users.
This stack leaves GitHub trust, deployment workflows and the public website unchanged.
