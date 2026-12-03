package com.jotlite.app.validation;

import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.UUID;
import java.util.function.Consumer;

import javax.net.ssl.HttpsURLConnection;

final class WebDavCheck {
    private static final String ROOT = "https://dav.jianguoyun.com/dav/";
    private static final String DIRECTORY = ROOT + "JotLiteValidation/";
    private static final byte[] VERSION_ONE = bytes("{\"内容\":\"版本一\"}");
    private static final byte[] VERSION_TWO = bytes("{\"内容\":\"版本二\"}");
    private static final int UPLOAD_CHUNK = 64 * 1024;
    private static final int INTERRUPTED_SIZE = 8 * 1024 * 1024;

    private final Consumer<String> log;
    private final URL file;

    WebDavCheck(Consumer<String> log) throws IOException {
        this.log = log;
        file = new URL(DIRECTORY + "jotlite-a02-" + UUID.randomUUID() + ".json");
    }

    void checkAuthentication() throws IOException {
        HttpsURLConnection connection = connect(new URL(ROOT), "GET", null);
        try {
            int status = connection.getResponseCode();
            log.accept("WebDAV 根目录无凭据读取：HTTP " + status);
            require(isAuthenticationFailure(status), "未确认 WebDAV 根目录拒绝无凭据访问");
            log.accept("A02 无凭据访问拦截通过。");
        } finally {
            connection.disconnect();
        }
    }

    void run(String email, String password) throws IOException {
        String authorization = "Basic " + Base64.encodeToString(bytes(email + ":" + password), Base64.NO_WRAP);
        Reply initial = request("GET", authorization, null, null, null);
        log.accept("认证 GET 新文件：HTTP " + initial.status);
        if (isAuthenticationFailure(initial.status)) throw new CheckFailure("账号认证失败或第三方应用未获授权");
        if (initial.status == 409) throw new CheckFailure("请先在坚果云创建 JotLiteValidation 文件夹并授权");
        require(initial.status == 404, "预期测试文件尚不存在，停止写入");
        log.accept("验证文件：" + file.getPath());

        try {
            Reply created = request("PUT", authorization, "If-None-Match", "*", VERSION_ONE);
            log.accept("创建样本 If-None-Match: *：HTTP " + created.status);
            if (created.status == 409) throw new CheckFailure("请先在坚果云创建 JotLiteValidation 文件夹并授权");
            require(created.success(), "测试文件创建失败");
            Reply baseline = getAndCheck(authorization, VERSION_ONE, "读取版本一");
            Reply anonymous = request("GET", null, null, null, null);
            log.accept("无凭据读取：HTTP " + anonymous.status);

            Reply repeated = request("PUT", authorization, "If-None-Match", "*", VERSION_TWO);
            Reply afterRepeated = request("GET", authorization, null, null, null);
            boolean createCheckPassed = reportRejected("已存在文件 If-None-Match: *", repeated, afterRepeated, VERSION_ONE);
            require(afterRepeated.status == 200 && afterRepeated.body != null, "条件写入后无法读取测试文件");

            boolean versionCheckPassed = checkIfMatch(authorization, baseline, afterRepeated);

            Reply reset = request("PUT", authorization, null, null, VERSION_ONE);
            require(reset.success(), "中断测试的基线写入失败");
            getAndCheck(authorization, VERSION_ONE, "中断测试基线");
            boolean submittedPrefix = interruptUpload(authorization);
            Reply interrupted = request("GET", authorization, null, null, null);
            log.accept("中断后 GET：HTTP " + interrupted.status + "，" + interrupted.describe(VERSION_ONE));
            require(interrupted.status == 200 || interrupted.status == 404, "中断后远端状态未确认，停止重试");

            Reply retry = request("PUT", authorization, null, null, VERSION_TWO);
            log.accept("确认远端状态后重新上传：HTTP " + retry.status);
            require(retry.success(), "中断后重试失败");
            getAndCheck(authorization, VERSION_TWO, "读取重试结果");
            boolean authCheckPassed = isAuthenticationFailure(anonymous.status);
            log.accept("本轮结果：读写和重新上传通过；无凭据拦截 " + authCheckPassed
                    + "；发送部分数据后主动中断 " + submittedPrefix + "；防复写 " + createCheckPassed
                    + "；If-Match 拦截旧版本并写入当前版本 " + versionCheckPassed + "。");
        } finally {
            try {
                Reply deleted = request("DELETE", authorization, null, null, null);
                log.accept("清理验证文件：HTTP " + deleted.status);
                if (!deleted.success() && deleted.status != 404) log.accept("请按上述路径清理本轮验证文件。");
            } catch (IOException error) {
                log.accept("清理结果未知，请按上述路径检查本轮验证文件。");
            }
        }
    }

    private Reply getAndCheck(String authorization, byte[] expected, String phase) throws IOException {
        Reply reply = request("GET", authorization, null, null, null);
        log.accept(phase + "：HTTP " + reply.status + "，" + reply.describe(expected)
                + "，ETag " + reply.etagType()
                + "，Last-Modified " + (reply.lastModified == null ? "无" : "有"));
        require(reply.matches(expected), phase + "校验失败");
        return reply;
    }

    private boolean checkIfMatch(String authorization, Reply baseline, Reply current) throws IOException {
        boolean hasOldEtag = baseline.hasEtag() && !baseline.etag.equals(current.etag);
        String staleEtag = hasOldEtag ? baseline.etag : "\"jotlite-stale-" + UUID.randomUUID() + "\"";
        byte[] staleBody = Arrays.equals(current.body, VERSION_TWO) ? VERSION_ONE : VERSION_TWO;
        Reply stale = request("PUT", authorization, "If-Match", staleEtag, staleBody);
        Reply afterStale = request("GET", authorization, null, null, null);
        String phase = hasOldEtag ? "实际旧 ETag If-Match" : "不匹配的 If-Match";
        boolean rejectsStale = reportRejected(phase, stale, afterStale, current.body);
        require(afterStale.status == 200 && afterStale.body != null, "过期条件写入后无法读取测试文件");
        if (!afterStale.hasEtag()) {
            log.accept("缺少 ETag，跳过使用当前 ETag 的 If-Match 请求。");
            return false;
        }

        byte[] replacement = Arrays.equals(afterStale.body, VERSION_TWO) ? VERSION_ONE : VERSION_TWO;
        Reply matched = request("PUT", authorization, "If-Match", afterStale.etag, replacement);
        Reply afterMatched = request("GET", authorization, null, null, null);
        boolean matchesBody = afterMatched.matches(replacement);
        boolean updatesEtag = afterMatched.hasEtag() && !afterStale.etag.equals(afterMatched.etag);
        log.accept("当前 If-Match（ETag " + afterStale.etagType() + "）：HTTP " + matched.status
                + "，正文匹配 " + matchesBody + "，ETag 变化 " + updatesEtag);
        return rejectsStale && matched.success() && matchesBody && updatesEtag;
    }

    private boolean reportRejected(String phase, Reply write, Reply read, byte[] expected) {
        boolean unchanged = read.matches(expected);
        log.accept(phase + "：HTTP " + write.status + "，原内容保留 " + unchanged);
        return write.status == 412 && unchanged;
    }

    private boolean interruptUpload(String authorization) throws IOException {
        HttpsURLConnection connection = connect(file, "PUT", authorization);
        connection.setRequestProperty("Content-Type", "application/octet-stream");
        connection.setDoOutput(true);
        connection.setFixedLengthStreamingMode(INTERRUPTED_SIZE);
        boolean prefixWritten = false;
        try (OutputStream output = connection.getOutputStream()) {
            byte[] prefix = new byte[UPLOAD_CHUNK];
            Arrays.fill(prefix, (byte) 'A');
            output.write(prefix);
            output.flush();
            prefixWritten = true;
            log.accept("客户端已写出部分请求体，主动断开连接。");
            return true;
        } catch (IOException error) {
            // The fixed-length stream rejects close when the request body is incomplete.
            if (prefixWritten) return true;
            log.accept("请求中断，发送进度未确认：" + error.getClass().getSimpleName());
            return false;
        } finally {
            connection.disconnect();
        }
    }

    private Reply request(String method, String auth, String header, String value, byte[] body) throws IOException {
        HttpsURLConnection connection = connect(file, method, auth);
        if (header != null) connection.setRequestProperty(header, value);
        try {
            if (body != null) {
                connection.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(body.length);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(body);
                }
            }
            int status = connection.getResponseCode();
            byte[] response = null;
            if ("GET".equals(method) && status == 200) {
                try (InputStream input = connection.getInputStream()) {
                    response = readSample(input);
                }
            }
            return new Reply(status, connection.getHeaderField("ETag"), connection.getHeaderField("Last-Modified"), response);
        } finally {
            connection.disconnect();
        }
    }

    private static HttpsURLConnection connect(URL url, String method, String auth) throws IOException {
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
        connection.setRequestMethod(method);
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(12000);
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setRequestProperty("Cache-Control", "no-cache, no-store");
        if (auth != null) connection.setRequestProperty("Authorization", auth);
        return connection;
    }

    private static byte[] readSample(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int count;
        while ((count = input.read(buffer)) != -1) {
            output.write(buffer, 0, count);
            if (output.size() > UPLOAD_CHUNK * 2) return null;
        }
        return output.toByteArray();
    }

    private static byte[] bytes(String value) {
        return value.getBytes(StandardCharsets.UTF_8);
    }

    private static boolean isAuthenticationFailure(int status) {
        return status == 401 || status == 403;
    }

    private static void require(boolean accepted, String message) throws IOException {
        if (!accepted) throw new CheckFailure(message);
    }

    static final class CheckFailure extends IOException {
        CheckFailure(String message) {
            super(message);
        }
    }

    private record Reply(int status, String etag, String lastModified, byte[] body) {
        boolean success() {
            return status >= 200 && status < 300;
        }

        boolean strongEtag() {
            return etag != null && etag.length() >= 2 && etag.startsWith("\"") && etag.endsWith("\"");
        }

        boolean hasEtag() {
            return etag != null && !etag.isEmpty();
        }

        String etagType() {
            if (!hasEtag()) return "无";
            if (strongEtag()) return "强";
            if (etag.startsWith("W/\"") && etag.endsWith("\"")) return "弱";
            return "非标准格式";
        }

        boolean matches(byte[] expected) {
            return status == 200 && body != null && Arrays.equals(expected, body);
        }

        String describe(byte[] expected) {
            if (status == 404) return "文件不存在";
            if (status != 200) return "正文状态未知";
            if (body == null) return "正文超过采样上限";
            if (matches(expected)) return "原内容完整";
            return "正文变化（" + body.length + " 字节）";
        }
    }
}
