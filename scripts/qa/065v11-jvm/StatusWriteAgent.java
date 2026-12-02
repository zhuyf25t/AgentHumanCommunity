package ahc.qa;

import java.lang.classfile.ClassFile;
import java.lang.classfile.ClassTransform;
import java.lang.classfile.instruction.InvokeInstruction;
import java.lang.constant.ClassDesc;
import java.lang.constant.MethodTypeDesc;
import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.nio.ByteBuffer;
import java.nio.channels.AsynchronousSocketChannel;
import java.nio.channels.CompletionHandler;
import java.nio.file.Path;
import java.security.ProtectionDomain;
import java.util.concurrent.atomic.AtomicInteger;

/** Test-only probe for FS2's one call that submits a buffer to the JDK socket. */
public final class StatusWriteAgent {
    private static final String FS2_SOCKET = "fs2/io/net/SocketCompanionPlatform$AsyncSocket";
    private static final String JDK_SOCKET = "java/nio/channels/AsynchronousSocketChannel";
    private static final String WRITE_ARGS = "(Ljava/nio/ByteBuffer;Ljava/lang/Object;Ljava/nio/channels/CompletionHandler;)V";
    private static StatusWriteLog log;

    public static void premain(String output, Instrumentation instrumentation) throws Exception {
        log = new StatusWriteLog(Path.of(output));
        instrumentation.addTransformer(new ClassFileTransformer() {
            @Override
            public byte[] transform(ClassLoader loader, String name, Class<?> redefined,
                                    ProtectionDomain domain, byte[] bytes) {
                if (!FS2_SOCKET.equals(name)) return null;
                var cf = ClassFile.of();
                var matches = new AtomicInteger();
                var instrumented = cf.transformClass(cf.parse(bytes), ClassTransform.transformingMethodBodies((code, element) -> {
                    if (element instanceof InvokeInstruction call && call.owner().asInternalName().equals(JDK_SOCKET)
                            && call.name().equalsString("write") && call.type().equalsString(WRITE_ARGS)) {
                        code.invokestatic(ClassDesc.of("ahc.qa.StatusWriteAgent"), "write",
                                MethodTypeDesc.ofDescriptor("(L" + JDK_SOCKET + ";" + WRITE_ARGS.substring(1)));
                        matches.incrementAndGet();
                    } else {
                        code.with(element);
                    }
                }));
                System.err.println("AHC QA FS2 socket write call sites: " + matches.get());
                if (matches.get() != 1) throw new IllegalStateException("Expected exactly one FS2 socket write call");
                return instrumented;
            }
        });
    }

    public static <A> void write(AsynchronousSocketChannel channel, ByteBuffer buffer, A attachment,
                                 CompletionHandler<Integer, ? super A> original) {
        var stream = log.upgradedStream(channel, buffer);
        if (stream == null) {
            channel.write(buffer, attachment, original);
            return;
        }
        // FS2 owns/reuses the original buffer after its completion handler returns.
        var view = buffer.asReadOnlyBuffer();
        var observed = new CompletionHandler<Integer, A>() {
            long submitted;

            @Override
            public void completed(Integer count, A value) {
                long completed = System.nanoTime();
                try {
                    if (count > 0) {
                        var confirmed = new byte[count];
                        view.get(confirmed);
                        log.enqueue(stream, submitted, completed, confirmed);
                    }
                } finally {
                    original.completed(count, value);
                }
            }

            @Override
            public void failed(Throwable error, A value) { original.failed(error, value); }
        };
        observed.submitted = System.nanoTime();
        channel.write(buffer, attachment, observed);
    }
}
