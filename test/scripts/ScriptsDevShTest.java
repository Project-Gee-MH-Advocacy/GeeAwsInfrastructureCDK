import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/** Check the launcher from another directory without contacting AWS or npm. */
public final class ScriptsDevShTest {
    public static void main(String[] args) throws Exception {
        Path root = Files.createTempDirectory("caller ");
        Path bin = Files.createDirectory(root.resolve("bin"));
        Path fake = Files.writeString(bin.resolve("java"), """
                #!/bin/sh
                printf '%s\\n' "$PWD" "$GEE_AGENT_JAR" "$@"
                exit 17
                """);
        try {
            if (!fake.toFile().setExecutable(true)) throw new AssertionError("Cannot create stub");
            String dev = Path.of("scripts/dev.sh").toRealPath().toString();
            var builder = new ProcessBuilder("sh", dev, "diff").directory(root.toFile()).redirectErrorStream(true);
            builder.environment().put("JAVA_HOME_21_X64", root.toString());
            builder.environment().put("GEE_AGENT_JAR", "a file.jar");
            var child = builder.start();
            var lines = child.inputReader().lines().toList();
            var expected = List.of(Path.of("").toRealPath().toString(), root.toRealPath().resolve("a file.jar").toString(),
                    "--source", "21", "scripts/Dev.java", "diff");
            if (child.waitFor() != 17 || !lines.equals(expected)) throw new AssertionError(lines);
            var invalid = builder.command("sh", dev).start();
            if (invalid.waitFor() != 2 || !invalid.inputReader().readLine().startsWith("Usage:")) {
                throw new AssertionError("No action must produce usage");
            }
        } finally {
            Files.delete(fake);
            Files.delete(bin);
            Files.delete(root);
        }
    }
}
