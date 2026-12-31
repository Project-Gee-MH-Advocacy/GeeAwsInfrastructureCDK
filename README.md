# GeeAwsInfrastructureCDK

Build the private **GeeAgentPipelineDev** stack in Canada Central from a tested Java archive.
It serves fictional library scenarios through authenticated Lambda invocation. There is no website endpoint,
live model call or patient data store. A GitHub push tests the stack without deploying it.

[Verify locally](#2-verify-locally) · [Deploy to DEV](#3-deploy-to-dev) · [Recover](#4-recover-a-failed-change)

## 1. Deployment path

```mermaid
flowchart TD
    accTitle: Validate and deploy the isolated DEV pipeline
    accDescr: An operator checks a tested JAR and DEV identity before a CDK diff and deployment. Smoke tests check the deployed bytes and contract.
    A["Tested Java archive"] --> B{"Digest matches?"}
    B -->|Yes| C{"DEV identity matches?"}
    B -->|No| H["Stop before deployment"]
    C -->|No| H
    C -->|Yes| D["Review template diff"]
    D --> E["Deploy private Lambda"]
    E --> F{"Deployed digest matches?"}
    F -->|Yes| G["Check three synthetic responses"]
    F -->|No| I["Stop and inspect stack events"]
```

[DevStack](lib/dev-stack.ts) creates one Java 17 function with 512 MiB and a 15-second timeout.
The application limits the synthetic request itself to three seconds. Its execution role writes only to
the stack log group. Logs expire after seven days. Stack deletion removes the group.
The function has no URL, API Gateway, schedule, model permission or grant to read the prior application.

The private backend supplies the JAR. Never commit it, a cloud assembly, account configuration or credentials here.
The stack stages the JAR with the CDK bootstrap assets of the selected environment.
Building and testing a template performs no deployment. AWS deployment and invocations can incur charges.

## 2. Verify locally

Use Node.js 24, npm, Bash, OpenSSL and jq. Run from the repository root.

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm test
bash scripts/test-dev.sh
```

The [template tests](test/dev.test.ts) synthesize a disposable fixture and check the handler, role, logs and
absent public routes. The [operator tests](scripts/test-dev.sh) use fake commands to check identity, digest drift,
failed deploys, hidden reply text and rollback preconditions. Neither test calls a live AWS service.
Use a separate directory per concurrent build. A fresh npm cache requires registry access.

## 3. Deploy to DEV

An authorized operator needs an existing, bootstrapped DEV account, AWS CLI v2 and the
`project-g-dev` profile. Obtain the expected account independently from the DEV account owner.
Set `GEE_DEV_ACCOUNT` to that account, `GEE_AGENT_JAR` to the tested private artifact and `GEE_AGENT_SHA256`
to its approved lowercase digest. Use the same artifact throughout. Never fill in the expected digest
from an unverified download.

```bash
bash scripts/dev.sh synth
bash scripts/dev.sh diff
```

Synthesis disables lookups and credential discovery. The connected commands reject conflicting profiles,
credential overrides, a different account or region and changed artifact bytes. Review the template diff,
especially IAM grants, replacements, public reachability and log retention.
The [operator wrapper](scripts/dev.sh) does not bootstrap an account or accept an alternate stack name.

After the diff is approved, run `bash scripts/dev.sh deploy`. CDK requests confirmation for changes.
The wrapper then checks the deployed Lambda digest and invokes these three cases.
Use `bash scripts/dev.sh smoke` to repeat verification without a deployment.

| Scenario      | Expected result                                       |
| ------------- | ----------------------------------------------------- |
| `map`         | Exact map reply, one guide citation and full coverage |
| `unsupported` | Only the unavailable outcome                          |
| `cancel`      | Only the cancelled outcome                            |

## 4. Recover a failed change

On account or digest mismatch, stop and inspect the profile and build record. On a failed deployment,
inspect CloudFormation events and wait for rollback to finish. A failed smoke test after a successful update
does not roll the function back automatically. Restore the last verified CDK revision and matching archive,
review the diff, deploy and repeat smoke verification. For a first deployment, keep the stack isolated
and inspect the failure before retrying. Never redirect production traffic here.

When changing the handler or a supported scenario, update the template assertions, smoke test and
[consumer contract](https://github.com/Project-Gee-MH-Advocacy/GeeTestingPlatform/tree/main/agent)
together. Report errors using synthetic cases and the failing step only.
