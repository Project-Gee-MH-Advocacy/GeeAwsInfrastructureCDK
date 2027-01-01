import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.PrintStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import static java.nio.charset.StandardCharsets.UTF_8;

/** Exercises the actual operator and JSON validation with no AWS, CDK or registry access. */
final class DevTest implements Dev.Runner {
    private static final String ACCOUNT = "000000000042";
    private static final String READY = """
            {"outcome":"ready","coveragePercent":100,"citations":["guide"],
            "answer":"Printed maps are available at the welcome desk.",
            "ask":"Could you explain where to find a map?"}
            """;
    private static final List<String> PAYLOADS = List.of(
            "{\"scenario\":\"map\"}", "{\"scenario\":\"unsupported\"}", "{\"scenario\":\"missing\"}",
            "{\"scenario\":\"stale\"}", "{\"scenario\":\"unsafe\"}", "{\"scenario\":\"cancel\"}",
            "{\"scenario\":\"timeout\"}", "{\"scenario\":\"interrupted\"}", "{\"scenario\":\"map\",\"extra\":true}");
    private static final List<String> OUTCOMES = List.of("ready", "unavailable", "unavailable", "unavailable",
            "unavailable", "cancelled", "timed_out", "interrupted", "unavailable");
    private final List<String> trace = new ArrayList<>();
    private final Path jar;
    private final byte[] digest;
    private Path staged;
    private String fault;
    private int invocations;

    public static void main(String[] args) throws Exception {
        checkSources();
        Path dir = Files.createTempDirectory("gee test ");
        Path jar = dir.resolve("app release.jar");
        try {
            Files.writeString(jar, "synthetic build\n");
            var suite = new DevTest(jar);
            suite.checkCli();
            suite.checkOperator();
        } finally {
            Files.deleteIfExists(jar);
            Files.delete(dir);
        }
        System.out.println("DEV operator checks passed with simulated AWS, CDK and npm.");
    }

    private static void checkSources() throws IOException {
        var dependency = Pattern.compile("(?i)\\b(?:python|pypy|pip|pytest)(?:\\d+(?:\\.\\d+)*)?\\b|\\.py\\b");
        for (String root : List.of(".github/workflows", "bin", "lib", "scripts", "test", "package.json")) {
            try (var paths = Files.walk(Path.of(root))) {
                for (Path path : paths.filter(Files::isRegularFile).toList()) {
                    if (path.equals(Path.of("test/DevTest.java"))) continue;
                    check(!dependency.matcher(path.toString()).find(), path);
                    String content = Files.readString(path);
                    check(!dependency.matcher(content).find(), path);
                    if (path.toString().endsWith(".sh")) {
                        check(content.startsWith("#!/bin/sh\n"), "Expected a POSIX shell launcher in " + path);
                    }
                }
            }
        }
    }

    private DevTest(Path jar) throws Exception {
        this.jar = jar;
        digest = MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(jar));
    }

    private static void check(boolean valid, Object detail) {
        if (!valid) throw new AssertionError(detail);
    }

    private static void offline(Map<String, String> env) {
        check(!env.containsKey("AWS_PROFILE") && !env.containsKey("AWS_DEFAULT_PROFILE"), "connected profile");
        check("/dev/null".equals(env.get("AWS_CONFIG_FILE")), "AWS config");
        check("/dev/null".equals(env.get("AWS_SHARED_CREDENTIALS_FILE")), "AWS credentials");
    }

    @Override
    public void run(List<String> command, Map<String, String> env, Path output) throws IOException {
        staged = Path.of(env.get("GEE_AGENT_JAR"));
        check(!staged.equals(jar) && Files.mismatch(jar, staged) == -1, "staged JAR");
        check("ca-central-1".equals(env.get("CDK_DEFAULT_REGION")) && ACCOUNT.equals(env.get("CDK_DEFAULT_ACCOUNT")),
                "CDK target");
        if ("npm".equals(command.getFirst())) {
            offline(env);
            check(command.equals(List.of("npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"))
                    || command.equals(List.of("npm", "run", "build")), command);
            trace.add(command.get(1));
            if (fault.equals("build") && command.get(1).equals("run")) throw new IOException("build failed");
        } else if ("node_modules/.bin/cdk".equals(command.getFirst())) {
            check(command.subList(0, 6).equals(List.of("node_modules/.bin/cdk", "-a", "node dist/bin/dev.js",
                    "--no-lookups", "--no-notices", "--no-version-reporting")), command);
            String action = command.get(6);
            check(command.get(7).equals("GeeAgentPipelineDev"), command);
            List<String> flags = command.subList(8, command.size());
            switch (action) {
                case "synth" -> {
                    offline(env);
                    check(flags.equals(List.of("--quiet")), flags);
                }
                case "diff" -> check(flags.equals(List.of("--profile", "project-g-dev", "--exclusively",
                        "--method=template")), flags);
                case "deploy" -> check(flags.equals(List.of("--profile", "project-g-dev", "--exclusively",
                        "--require-approval", "any-change")), flags);
                default -> throw new AssertionError(action);
            }
            trace.add(action);
            if (action.equals("deploy") && fault.equals("deploy")) throw new IOException("deploy failed");
        } else {
            check(command.subList(0, 5).equals(List.of("aws", "--profile", "project-g-dev", "--region", "ca-central-1")),
                    command);
            check("true".equals(env.get("AWS_IGNORE_CONFIGURED_ENDPOINT_URLS"))
                    && "1".equals(env.get("AWS_MAX_ATTEMPTS")), "endpoint controls");
            String operation = command.get(5) + " " + command.get(6);
            trace.add(operation);
            switch (operation) {
                case "sts get-caller-identity" -> Files.writeString(output, fault.equals("account") ||
                        (fault.equals("after-deploy") && trace.contains("deploy")) ? "000000000007" : ACCOUNT + "\n");
                case "cloudformation describe-stacks" -> {
                    check(command.get(8).equals("GeeAgentPipelineDev") && command.get(10).contains("FunctionName"), command);
                    Files.writeString(output, switch (fault) {
                        case "missing" -> "None";
                        case "invalid" -> "not/a/function";
                        default -> "SyntheticFunction";
                    });
                }
                case "lambda get-function-configuration" -> {
                    check(command.get(8).equals("SyntheticFunction") && command.get(10).equals("[Runtime,CodeSha256]")
                            && command.get(12).equals("json"), command);
                    String runtime = fault.equals("runtime") ? "unknown" : "java21";
                    String hash = fault.equals("drift") ? "mismatch" : Base64.getEncoder().encodeToString(digest);
                    Files.writeString(output, "[\"" + runtime + "\",\"" + hash + "\"]");
                }
                case "lambda invoke" -> invoke(command, output);
                default -> throw new AssertionError(operation);
            }
        }
    }

    private void invoke(List<String> command, Path output) throws IOException {
        check(command.subList(7, 14).equals(List.of("--function-name", "SyntheticFunction", "--invocation-type",
                "RequestResponse", "--cli-binary-format", "raw-in-base64-out", "--payload")), command);
        check(command.get(14).equals(PAYLOADS.get(invocations)), command);
        Path reply = Path.of(command.getLast());
        check(Files.size(reply) == 0 && Files.size(output) == 0, "stale response");
        String expected = OUTCOMES.get(invocations++);
        String result = expected.equals("ready") ? READY : "{\"outcome\":\"" + expected + "\"}";
        if (fault.equals("coverage")) result = result.replace("100", "50");
        if (fault.equals("wrong-outcome")) result = result.replace("timed_out", "interrupted");
        if (fault.equals("accepts-extra") && invocations == 9) result = READY;
        if (fault.equals("leakage") && invocations == 8) result = "{\"outcome\":\"interrupted\",\"answer\":\"HIDDEN_RESPONSE\"}";
        if (fault.equals("duplicate")) result += result;
        if (!(fault.equals("empty-body") && invocations == 4)) Files.writeString(reply, result);
        Files.writeString(output, switch (fault) {
            case "function" -> "{\"StatusCode\":200,\"FunctionError\":\"Handled\"}";
            case "wrong-status" -> "{\"StatusCode\":202}";
            case "duplicate-status" -> "{\"StatusCode\":200}{\"StatusCode\":200}";
            default -> "{\"StatusCode\":200}";
        });
    }

    private void exercise(String action, String failure, Map<String, String> overrides, String expected) throws Exception {
        var env = new HashMap<>(Map.of("GEE_AGENT_JAR", jar.toString(), "GEE_DEV_ACCOUNT", ACCOUNT,
                "GEE_AGENT_SHA256", HexFormat.of().formatHex(digest)));
        env.putAll(overrides);
        trace.clear();
        invocations = 0;
        fault = failure;
        var capture = new ByteArrayOutputStream();
        PrintStream console = System.out;
        try (var out = new PrintStream(capture, true, UTF_8)) {
            System.setOut(out);
            Dev.run(action, env, this);
            check(expected == null, "unexpected success for " + fault);
        } catch (IOException | IllegalStateException e) {
            check(expected != null && e.getMessage().contains(expected), failure + " | " + e);
            check(!e.getMessage().contains("HIDDEN_RESPONSE"), "error leak");
        } finally {
            System.setOut(console);
            check(staged == null || Files.notExists(staged.getParent()), "scratch not removed");
            check(!capture.toString(UTF_8).contains("HIDDEN_RESPONSE"), "output leak");
        }
    }

    // Give each child a private working directory and only local stand-ins on PATH.
    private void checkCli() throws Exception {
        Path root = Files.createTempDirectory(jar.getParent(), "operator ");
        try {
            Files.createDirectories(root.resolve("node_modules/.bin"));
            Files.createSymbolicLink(root.resolve("node_modules/.bin/cdk"), Path.of("/usr/bin/true"));
            Files.createSymbolicLink(root.resolve("npm"), Path.of("/usr/bin/true"));
            Files.createSymbolicLink(root.resolve("jq"), Path.of("/usr/bin/false"));
            Files.createSymbolicLink(root.resolve("aws"), Path.of("/usr/bin/false"));
            Path lock = Files.createFile(root.resolve("package-lock.json"));
            cli(root, 2, "Usage:");
            cli(root, 2, "Usage:", "invalid");
            cli(root, 1, "Missing package-lock.json", "synth");
            Files.writeString(lock, "{}");
            cli(root, 1, "Missing jq", "smoke");
            cli(root, 1, "aws failed", "diff");
            cli(root, 0, "ca-central-1 • synth", "synth");
            Path empty = Files.createFile(root.resolve("empty.jar"));
            exercise("synth", "", Map.of("GEE_AGENT_JAR", empty.toString()), "nonempty");
            Files.writeString(empty, "not readable");
            Files.setPosixFilePermissions(empty, java.util.Set.of());
            if (!Files.isReadable(empty)) {
                exercise("synth", "", Map.of("GEE_AGENT_JAR", empty.toString()), "readable");
            }
        } finally {
            try (var paths = Files.walk(root)) {
                for (Path path : paths.sorted(java.util.Comparator.reverseOrder()).toList()) Files.delete(path);
            }
        }
    }

    private void cli(Path root, int status, String message, String... args) throws Exception {
        var cmd = new ArrayList<String>();
        cmd.add(Path.of(System.getProperty("java.home"), "bin/java").toString());
        String agent = System.getProperty("gee.test.agent");
        if (agent != null) cmd.add(agent);
        Path classes = Path.of(Dev.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        cmd.addAll(List.of("-cp", classes.toString(), "Dev"));
        cmd.addAll(List.of(args));
        var builder = new ProcessBuilder(cmd).directory(root.toFile()).redirectErrorStream(true);
        builder.environment().clear();
        builder.environment().putAll(Map.of("PATH", root.toString(), "GEE_DEV_ACCOUNT", ACCOUNT,
                "GEE_AGENT_JAR", jar.toString(), "GEE_AGENT_SHA256", HexFormat.of().formatHex(digest)));
        var process = builder.start();
        String output = new String(process.getInputStream().readAllBytes(), UTF_8);
        check(process.waitFor() == status && output.contains(message), message + " / " + output);
    }

    private void checkOperator() throws Exception {
        try {
            Dev.connectedFlags("synth");
            throw new AssertionError("synth cannot use a profile");
        } catch (IllegalArgumentException expected) {
            check(expected.getMessage().contains("Invalid stack"), expected);
        }
        try {
            Dev.expectedOutcome("unknown");
            throw new AssertionError("unreviewed scenario");
        } catch (IllegalStateException expected) {
            check(expected.getMessage().contains("Unknown smoke"), expected);
        }
        exercise("synth", "", Map.of("CDK_DEFAULT_ACCOUNT", ACCOUNT, "AWS_REGION", Dev.REGION), null);
        var sts = "sts get-caller-identity";
        exercise("destroy", "", Map.of(), "Invalid stack operation");
        check(trace.isEmpty(), trace);
        for (int i = 0; i < 2; i++) {
            exercise("synth", "", Map.of("AWS_PROFILE", "project-g-dev"), null);
            check(trace.equals(List.of("ci", "run", "synth")), trace);
        }
        exercise("diff", "", Map.of(), null);
        check(trace.equals(List.of(sts, "ci", "run", "diff")), trace);
        for (String action : List.of("deploy", "smoke")) {
            exercise(action, "", Map.of(), null);
            var sequence = new ArrayList<>(List.of(sts));
            if (action.equals("deploy")) sequence.addAll(List.of("ci", "run", "deploy", sts));
            sequence.addAll(List.of("cloudformation describe-stacks", "lambda get-function-configuration"));
            sequence.addAll(java.util.Collections.nCopies(9, "lambda invoke"));
            check(trace.equals(sequence) && invocations == 9, trace);
        }
        exercise("deploy", "account", Map.of(), "identity mismatch");
        check(trace.equals(List.of(sts)), trace);
        exercise("deploy", "build", Map.of(), "build failed");
        check(trace.equals(List.of(sts, "ci", "run")), trace);
        exercise("deploy", "deploy", Map.of(), "deploy failed");
        check(trace.equals(List.of(sts, "ci", "run", "deploy")), trace);
        exercise("deploy", "after-deploy", Map.of(), "identity mismatch");
        check(trace.equals(List.of(sts, "ci", "run", "deploy", sts)), trace);
        for (String failure : List.of("runtime", "drift")) {
            exercise("smoke", failure, Map.of(), "tested JAR on the Java 21 runtime");
            check(trace.getLast().equals("lambda get-function-configuration"), trace);
        }
        exercise("smoke", "missing", Map.of(), "FunctionName");
        exercise("smoke", "invalid", Map.of(), "FunctionName");
        check(trace.getLast().equals("cloudformation describe-stacks"), trace);
        for (String failure : List.of("function", "wrong-status", "duplicate-status")) {
            exercise("smoke", failure, Map.of(), "Invocation failed for map");
        }
        Map<String, String> wrong = Map.of("coverage", "map", "leakage", "interrupted", "wrong-outcome", "timeout",
                "accepts-extra", "extra-field", "empty-body", "stale", "duplicate", "map");
        for (var failure : wrong.entrySet()) {
            exercise("smoke", failure.getKey(), Map.of(), "Unexpected result for " + failure.getValue());
        }
        for (String key : List.of("AWS_PROFILE", "AWS_REGION", "AWS_ENDPOINT_URL_STS", "AWS_SESSION_TOKEN",
                "AWS_SECRET_ACCESS_KEY", "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_CONFIG_FILE", "CDK_DEFAULT_ACCOUNT",
                "GEE_DEV_ACCOUNT", "GEE_AGENT_SHA256", "GEE_AGENT_JAR")) {
            exercise("deploy", key, Map.of(key, ""), key);
            check(trace.isEmpty(), trace);
        }
        Files.writeString(jar, "changed\n");
        exercise("deploy", "tamper", Map.of(), "digest mismatch");
        check(trace.isEmpty(), trace);
    }
}
