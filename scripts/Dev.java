import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static java.lang.ProcessBuilder.Redirect.*;

/** Operator for one private stack. The offline build never receives a connected profile. */
final class Dev {
    static final String STACK = "GeeAgentPipelineDev";
    static final String REGION = "ca-central-1";
    static final String PROFILE = "project-g-dev";
    private static final Set<String> ACTIONS = Set.of("synth", "diff", "deploy", "smoke");
    static final List<String> CDK = List.of("node_modules/.bin/cdk", "-a", "node dist/bin/dev.js",
            "--no-lookups", "--no-notices", "--no-version-reporting");

    @FunctionalInterface
    interface Runner {
        void run(List<String> command, Map<String, String> env, Path output) throws Exception;
    }

    private final Runner runner;
    private final Map<String, String> env;
    private final String account;
    private final Path scratch;

    public static void main(String[] args) {
        if (args.length != 1 || !ACTIONS.contains(args[0])) {
            System.err.println("Usage: sh scripts/dev.sh synth|diff|deploy|smoke");
            System.exit(2);
        }
        try {
            run(args[0], System.getenv(), Dev::execute);
        } catch (Exception e) {
            System.err.println(e.getMessage());
            System.exit(1);
        }
    }

    private static void execute(List<String> command, Map<String, String> env, Path output) throws Exception {
        var builder = new ProcessBuilder(command).inheritIO();
        builder.environment().clear();
        builder.environment().putAll(env);
        // Never echo Lambda response metadata or body, even when the CLI reports an error.
        if (output != null) builder.redirectOutput(output.toFile()).redirectError(DISCARD);
        var process = builder.start();
        if (process.waitFor() != 0) throw new IOException(command.getFirst() + " failed.");
    }

    static void run(String action, Map<String, String> environment, Runner runner) throws Exception {
        require(ACTIONS.contains(action), "Invalid stack operation.");
        Path scratch = Files.createTempDirectory("gee-dev-").toRealPath();
        try {
            new Dev(environment, runner, scratch).operate(action);
        } finally {
            try (var paths = Files.walk(scratch)) {
                for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) Files.delete(path);
            }
        }
    }

    private Dev(Map<String, String> environment, Runner runner, Path scratch) throws Exception {
        this.runner = runner;
        this.scratch = scratch;
        env = new HashMap<>(environment);
        account = env.getOrDefault("GEE_DEV_ACCOUNT", "");
        require(account.matches("[0-9]{12}"), "Supply the 12-digit GEE_DEV_ACCOUNT.");
        String digest = env.getOrDefault("GEE_AGENT_SHA256", "");
        require(digest.matches("[0-9a-f]{64}"), "Supply the lowercase hex GEE_AGENT_SHA256.");
        Path source = Path.of(env.getOrDefault("GEE_AGENT_JAR", ""));
        require(Files.isRegularFile(source) && Files.isReadable(source) && Files.size(source) > 0,
                "Supply a readable nonempty GEE_AGENT_JAR.");

        for (String key : env.keySet()) {
            boolean conflict = switch (key) {
                case "AWS_PROFILE", "AWS_DEFAULT_PROFILE" -> !PROFILE.equals(env.get(key));
                case "AWS_REGION", "AWS_DEFAULT_REGION", "CDK_DEFAULT_REGION" -> !REGION.equals(env.get(key));
                case "CDK_DEFAULT_ACCOUNT" -> !account.equals(env.get(key));
                default -> key.matches("AWS_(ACCESS_KEY.*|SECRET_.*|SESSION_TOKEN|SECURITY_TOKEN|ROLE_ARN|"
                    + "WEB_IDENTITY_.*|CONTAINER_CREDENTIALS_.*|CONFIG_FILE|SHARED_CREDENTIALS_FILE|"
                    + "ENDPOINT_URL.*|CA_BUNDLE)");
            };
            require(!conflict, "Conflicting " + key);
        }
        env.putAll(Map.of("AWS_IGNORE_CONFIGURED_ENDPOINT_URLS", "true", "AWS_EC2_METADATA_DISABLED", "true",
                "AWS_PAGER", "", "AWS_REGION", REGION, "AWS_DEFAULT_REGION", REGION, "AWS_MAX_ATTEMPTS", "1",
                "CDK_DEFAULT_ACCOUNT", account, "CDK_DEFAULT_REGION", REGION,
                "CDK_DISABLE_VERSION_CHECK", "1", "CDK_DISABLE_CLI_TELEMETRY", "true"));

        Path jar = Files.copy(source, scratch.resolve("agent.jar"));
        env.put("GEE_AGENT_JAR", jar.toString());
        var hash = MessageDigest.getInstance("SHA-256");
        try (var stream = new DigestInputStream(Files.newInputStream(jar), hash)) {
            stream.transferTo(OutputStream.nullOutputStream());
        }
        require(digest.equals(HexFormat.of().formatHex(hash.digest())), "JAR digest mismatch.");
    }

    private static void require(boolean valid, String explanation) {
        if (!valid) throw new IllegalStateException(explanation);
    }

    private void operate(String action) throws Exception {
        if (!action.equals("smoke")) {
            require(Files.size(Path.of("package-lock.json")) > 0, "Missing package-lock.json.");
        }
        if (action.equals("deploy") || action.equals("smoke")) {
            // Fail before a stack change if the JSON validator is missing.
            require(new ProcessBuilder("jq", "--version").redirectOutput(DISCARD).start().waitFor() == 0,
                    "Missing jq.");
        }
        System.out.printf("%s • %s • %s%n", STACK, REGION, action);
        if (!action.equals("synth")) {
            env.put("AWS_PROFILE", PROFILE);
            env.put("AWS_DEFAULT_PROFILE", PROFILE);
            verifyAccount();
        }
        if (!action.equals("smoke")) {
            var offline = new HashMap<>(env);
            offline.remove("AWS_PROFILE");
            offline.remove("AWS_DEFAULT_PROFILE");
            offline.put("AWS_CONFIG_FILE", "/dev/null");
            offline.put("AWS_SHARED_CREDENTIALS_FILE", "/dev/null");
            runner.run(List.of("npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"), offline, null);
            runner.run(List.of("npm", "run", "build"), offline, null);
            var cdk = new ArrayList<>(CDK);
            cdk.addAll(List.of(action, STACK));
            if (action.equals("synth")) {
                cdk.add("--quiet");
                runner.run(cdk, offline, null);
                return;
            }
            cdk.addAll(List.of("--profile", PROFILE, "--exclusively"));
            cdk.addAll(connectedFlags(action));
            runner.run(cdk, env, null);
            if (action.equals("diff")) return;
            verifyAccount();
        }
        smoke();
    }

    static List<String> connectedFlags(String action) {
        return switch (action) {
            case "diff" -> List.of("--method=template");
            case "deploy" -> List.of("--require-approval", "any-change");
            default -> throw new IllegalArgumentException("Invalid stack operation.");
        };
    }

    private Path aws(String... arguments) throws Exception {
        var command = new ArrayList<>(List.of("aws", "--profile", PROFILE, "--region", REGION));
        command.addAll(List.of(arguments));
        Path output = scratch.resolve("result");
        Files.writeString(output, "");
        runner.run(command, env, output);
        return output;
    }

    private void verifyAccount() throws Exception {
        Path output = aws("sts", "get-caller-identity", "--query", "Account", "--output", "text");
        require(account.equals(Files.readString(output).strip()), "DEV identity mismatch.");
    }

    private static boolean matches(Path file, String predicate, String value) throws Exception {
        return new ProcessBuilder("jq", "-es", "--arg", "expected", value, predicate, file.toString())
                .redirectOutput(DISCARD).redirectError(DISCARD).start().waitFor() == 0;
    }

    static String expectedOutcome(String scenario) {
        return switch (scenario) {
            case "map" -> "ready";
            case "unsupported", "missing", "stale", "unsafe", "extra-field" -> "unavailable";
            case "cancel" -> "cancelled";
            case "timeout" -> "timed_out";
            case "interrupted" -> "interrupted";
            default -> throw new IllegalStateException("Unknown smoke scenario.");
        };
    }

    private void smoke() throws Exception {
        String name = Files.readString(aws("cloudformation", "describe-stacks", "--stack-name", STACK,
                "--query", "Stacks[0].Outputs[?OutputKey=='FunctionName'].OutputValue | [0]", "--output", "text")).strip();
        require(name.matches("[A-Za-z0-9_-]{1,64}") && !name.equals("None"), "Missing or invalid FunctionName output.");
        Path configuration = aws("lambda", "get-function-configuration", "--function-name", name,
                "--query", "[Runtime,CodeSha256]", "--output", "json");
        String expected = Base64.getEncoder().encodeToString(HexFormat.of().parseHex(env.get("GEE_AGENT_SHA256")));
        require(matches(configuration, ". == [[\"java21\", $expected]]", expected),
                "Expected the tested JAR on the Java 21 runtime.");
        for (String scenario : List.of("map", "unsupported", "missing", "stale", "unsafe", "cancel",
                                       "timeout", "interrupted", "extra-field")) {
            String outcome = expectedOutcome(scenario);
            String payload = scenario.equals("extra-field") ? "{\"scenario\":\"map\",\"extra\":true}"
                    : "{\"scenario\":\"" + scenario + "\"}";
            Path reply = Files.writeString(scratch.resolve("reply"), "");
            Path status = aws("lambda", "invoke", "--function-name", name, "--invocation-type", "RequestResponse",
                    "--cli-binary-format", "raw-in-base64-out", "--payload", payload, "--output", "json", reply.toString());
            require(matches(status, "length == 1 and (.[0] | .StatusCode == 200 and (has(\"FunctionError\") | not))", ""),
                    "Invocation failed for " + scenario + ".");
            require(matches(reply, """
                    . == [if $expected == "ready" then
                        {outcome: "ready", coveragePercent: 100, citations: ["guide"],
                         answer: "Printed maps are available at the welcome desk.",
                         ask: "Could you explain where to find a map?"}
                    else {outcome: $expected} end]
                    """, outcome), "Unexpected result for " + scenario + ".");
            System.out.println("Passed " + scenario);
        }
    }
}
