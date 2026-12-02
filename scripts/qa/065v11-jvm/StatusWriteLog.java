package ahc.qa;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.BufferedWriter;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.AsynchronousSocketChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Map;
import java.util.WeakHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/** Decode only upgraded game connections; persist timing and movement metadata, never HTTP headers or frame bodies. */
final class StatusWriteLog {
    static final class Stream {
        String acceptHash;
        int statusSeq;
        byte[] tail = new byte[0];
        ByteArrayOutputStream fragments;
        int fragmentOpcode;
        boolean closed;
    }

    private static final class FrameError extends IOException {
        FrameError(String message) { super(message); }
    }
    private record Write(Stream stream, long submitted, long completed, byte[] bytes) {}
    private static final byte[] UPGRADE = "HTTP/1.1 101".getBytes(StandardCharsets.US_ASCII);
    private final Map<AsynchronousSocketChannel, Stream> streams = new WeakHashMap<>();
    private final LinkedBlockingQueue<Write> queue = new LinkedBlockingQueue<>(65536);
    private final ObjectMapper json = new ObjectMapper();
    private final BufferedWriter sink;
    private final Path stopMarker;
    private final long zeroNano;
    private final double zeroEpochMs;
    private volatile boolean running = true;
    private volatile boolean incomplete;

    StatusWriteLog(Path path) throws IOException {
        sink = Files.newBufferedWriter(path, StandardCharsets.UTF_8, StandardOpenOption.CREATE_NEW);
        stopMarker = path.resolveSibling(path.getFileName() + ".stop");
        long before = System.nanoTime();
        Instant epoch = Instant.now();
        zeroNano = before + (System.nanoTime() - before) / 2;
        zeroEpochMs = epoch.getEpochSecond() * 1000.0 + epoch.getNano() / 1e6;
        Thread worker = Thread.ofPlatform().daemon().name("ahc-qa-status-writes").start(this::drain);
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            running = false;
            try { worker.join(2000); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }));
    }

    synchronized Stream upgradedStream(AsynchronousSocketChannel ch, ByteBuffer bytes) {
        Stream stream = streams.get(ch);
        if (stream != null) return stream;
        if (bytes.remaining() < UPGRADE.length) return null;
        for (int i = 0; i < UPGRADE.length; i++) {
            if (bytes.get(bytes.position() + i) != UPGRADE[i]) return null;
        }
        stream = new Stream();
        streams.put(ch, stream);
        return stream;
    }

    void enqueue(Stream stream, long submitted, long completed, byte[] bytes) {
        if (!queue.offer(new Write(stream, submitted, completed, bytes))) {
            incomplete = true;
            System.err.println("AHC QA: socket timing queue overflow");
        }
    }

    private double epochMs(long nanos) { return zeroEpochMs + (nanos - zeroNano) / 1e6; }

    private ObjectNode event(String kind, Write write) {
        return json.createObjectNode().put("source", "jvm").put("event", kind)
                .put("acceptHash", write.stream.acceptHash).put("wallMs", epochMs(write.submitted))
                .put("monoMs", write.submitted / 1e6).put("writeCompletedWallMs", epochMs(write.completed));
    }

    private void append(ObjectNode event) throws IOException {
        sink.write(json.writeValueAsString(event));
        sink.newLine();
    }

    private void drain() {
        try (sink) {
            long lastFlush = System.nanoTime();
            long lastStopCheck = lastFlush;
            while (running || !queue.isEmpty()) {
                Write write = queue.poll(50, TimeUnit.MILLISECONDS);
                if (write != null && !write.stream.closed) {
                    try {
                        ingest(write);
                    } catch (FrameError malformed) {
                        write.stream.closed = true;
                        append(event("probe-stream-error", write).put("reason", malformed.getMessage()));
                    }
                }
                long now = System.nanoTime();
                if (now - lastFlush >= 50_000_000L) {
                    sink.flush();
                    lastFlush = now;
                }
                if (now - lastStopCheck >= 500_000_000L) {
                    if (Files.exists(stopMarker)) running = false;
                    lastStopCheck = now;
                }
            }
            append(json.createObjectNode().put("source", "jvm").put("event", "probe-end").put("incomplete", incomplete));
        } catch (Exception e) {
            incomplete = true;
            System.err.println("AHC QA: socket timing probe failed: " + e.getClass().getSimpleName());
        }
    }

    private void ingest(Write write) throws Exception {
        Stream stream = write.stream;
        byte[] data = write.bytes;
        if (stream.tail.length > 0) {
            data = Arrays.copyOf(stream.tail, stream.tail.length + write.bytes.length);
            System.arraycopy(write.bytes, 0, data, stream.tail.length, write.bytes.length);
        }
        int start = 0;
        if (stream.acceptHash == null) {
            // Only response bytes after an HTTP 101 status line can reach this code.
            String header = new String(data, 0, Math.min(data.length, 16384), StandardCharsets.ISO_8859_1);
            int end = header.indexOf("\r\n\r\n");
            if (end < 0) {
                if (data.length >= 16384) throw new FrameError("Oversized upgrade headers");
                stream.tail = data;
                return;
            }
            String key = Arrays.stream(header.substring(0, end).split("\r\n"))
                    .filter(line -> line.toLowerCase(Locale.ROOT).startsWith("sec-websocket-accept:"))
                    .findFirst().orElseThrow(() -> new FrameError("Missing upgrade accept")).split(":", 2)[1].trim();
            stream.acceptHash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(key.getBytes(StandardCharsets.US_ASCII)));
            append(event("ws-open", write));
            start = end + 4;
        }
        while (start + 2 <= data.length) {
            int first = data[start] & 255;
            int lengthCode = data[start + 1] & 255;
            if (lengthCode >= 128) throw new FrameError("Masked server frame");
            int header = lengthCode < 126 ? 2 : lengthCode == 126 ? 4 : 10;
            if (data.length - start < header) break;
            long length = header == 2 ? lengthCode : header == 4
                    ? Short.toUnsignedInt(ByteBuffer.wrap(data, start + 2, 2).getShort())
                    : ByteBuffer.wrap(data, start + 2, 8).getLong();
            if (length < 0 || length > 4 * 1024 * 1024) throw new FrameError("Unexpected frame size");
            if (data.length - start - header < length) break;
            int opcode = first & 15;
            if ((first & 0x70) != 0) throw new FrameError("Unexpected extension bits " + (first & 0x70));
            if (opcode == 8) {
                stream.closed = true;
                stream.tail = new byte[0];
                stream.fragments = null;
                return;
            }
            if (opcode < 8) message(write, opcode, (first & 128) != 0, data, start + header, (int) length);
            else if (opcode != 9 && opcode != 10) throw new FrameError("Unexpected control opcode " + opcode);
            start += header + (int) length;
        }
        stream.tail = Arrays.copyOfRange(data, start, data.length);
    }

    private void message(Write write, int opcode, boolean fin, byte[] bytes, int offset, int length) throws IOException {
        Stream stream = write.stream;
        if (opcode == 1 || opcode == 2) {
            if (stream.fragments != null) throw new FrameError("Interleaved data messages");
            if (fin) {
                if (opcode == 1) movement(write, bytes, offset, length);
                return;
            }
            stream.fragmentOpcode = opcode;
            stream.fragments = new ByteArrayOutputStream();
        } else if (opcode != 0 || stream.fragments == null) {
            throw new FrameError("Unexpected data opcode " + opcode);
        }
        if (stream.fragments.size() + length > 4 * 1024 * 1024) throw new FrameError("Oversized fragmented message");
        stream.fragments.write(bytes, offset, length);
        if (fin) {
            if (stream.fragmentOpcode == 1) movement(write, stream.fragments.toByteArray(), 0, stream.fragments.size());
            stream.fragments = null;
        }
    }

    private void movement(Write write, byte[] data, int start, int length) throws IOException {
        com.fasterxml.jackson.databind.JsonNode frame;
        try {
            frame = json.readTree(data, start, length);
        } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
            throw new FrameError("Invalid JSON in text message");
        }
        if (frame == null) throw new FrameError("Empty text message");
        String kind = frame.path("kind").asText();
        ObjectNode out;
        switch (kind) {
            case "Status" -> {
                var avatar = frame.path("self").path("avatar");
                out = event("status", write).put("statusSeq", ++write.stream.statusSeq)
                        .put("account", avatar.path("accountId").asText()).put("facing", avatar.path("facing").asText());
                out.set("tile", avatar.path("tile"));
            }
            case "Correction" -> {
                out = event("correction", write);
                out.set("tile", frame.path("tile"));
            }
            case "Welcome" -> out = event("welcome", write).put("role", frame.path("role").asText());
            default -> { return; }
        }
        append(out);
    }
}
