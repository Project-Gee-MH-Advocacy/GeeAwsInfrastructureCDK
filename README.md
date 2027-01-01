# GeeAwsInfrastructureCDK

[ProjectGee.com](https://projectgee.com/) · [How Gee works](https://projectgee.com/rights/how-it-works) · [Technical documentation](https://github.com/Project-Gee-MH-Advocacy/GeeTechnicalDocumentation#readme) · [DEV architecture](https://github.com/Project-Gee-MH-Advocacy/GeeTechnicalDocumentation/blob/main/documentation/examples/GeeAwsInfrastructureCDK.md)

Build **GeeAgentPipelineDev** from a tested Java 21 archive using AWS CDK and TypeScript.
This private Lambda in Canada Central runs fictional scenarios through authenticated invocations.
It has no website endpoint, live model call or patient data store.

[Deployment path](#1-deployment-path) · [Verify locally](#2-verify-locally) ·
[Deploy to DEV](#3-deploy-to-dev) · [Recover a failed change](#4-recover-a-failed-change)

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

| Artifact | What it proves |
| --- | --- |
| `GeeRpcFormat.jar` | The 20 v1 schemas and validator can be built in isolation. |
| `GeeAgentBusinessLogicImpl.jar` | The prompt, orchestration and evidence checks work without Lambda. |
| `agent.jar` | The handler, counters and tested libraries can run together. Use this file for the stack. |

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

| Request                                     | Expected response                                                                  |
| ------------------------------------------- | ---------------------------------------------------------------------------------- |
| `map`                                       | `ready`, exact answer and follow-up question, one guide citation and 100% coverage |
| `unsupported`, `missing`, `stale`, `unsafe` | Only `{"outcome":"unavailable"}`                                                   |
| `cancel`                                    | Only `{"outcome":"cancelled"}`                                                     |
| `timeout`                                   | Only `{"outcome":"timed_out"}`                                                     |
| `interrupted`                               | Only `{"outcome":"interrupted"}`                                                   |
| `{"scenario":"map","extra":true}`           | Only `{"outcome":"unavailable"}`                                                   |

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
