package com.jotlite.app.validation;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class StorageCheck {
    private static final String DATABASE = "jotlite-validation.db";
    private static final String ALIAS = "jotlite.validation.a03";
    private static final String PROCESS = UUID.randomUUID().toString();
    private static final String BODY = "{\"text\":\"安卓离线笔记\",\"tags\":[\"工作\"]}";
    private static final String SECRET = "a03-fixture-secret-40d6c9d071";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final byte[] ATTACHMENT = {0, 17, 42, (byte) 255};
    private static final byte[] CACHED_ATTACHMENT = {42};

    private final Context context;
    private final File pending;
    private final File cache;
    private final AtomicFile credential;

    StorageCheck(Context context) {
        this.context = context.getApplicationContext();
        File root = new File(context.getFilesDir(), "validation/attachments");
        pending = new File(root, "pending/probe.bin");
        cache = new File(root, "cache/probe.bin");
        credential = new AtomicFile(new File(context.getNoBackupFilesDir(), "a03-validation.credential"));
    }

    String write() throws Exception {
        try (Database database = new Database(context)) {
            SQLiteDatabase db = database.getWritableDatabase();
            ContentValues values = new ContentValues();
            values.put("id", 1);
            values.put("body", BODY);
            values.put("process_token", PROCESS);
            db.beginTransaction();
            try {
                check(db.replaceOrThrow("notes", null, values) != -1, "SQLite 提交失败");
                db.setTransactionSuccessful();
            } finally {
                db.endTransaction();
            }
            db.beginTransaction();
            try {
                check(db.delete("notes", "id = ?", new String[] {"1"}) == 1, "SQLite 回滚预置失败");
            } finally {
                db.endTransaction();
            }
            check(PROCESS.equals(readNote(db)), "SQLite 回滚后数据不一致");
        }

        writeAtomic(new AtomicFile(pending), ATTACHMENT);
        writeAtomic(new AtomicFile(cache), CACHED_ATTACHMENT);
        SecretKey key = readKey();
        if (key == null) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build());
            key = generator.generateKey();
        }
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] iv = cipher.getIV();
        byte[] encrypted = cipher.doFinal(SECRET.getBytes(StandardCharsets.UTF_8));
        byte[] packed = Arrays.copyOf(iv, iv.length + encrypted.length);
        System.arraycopy(encrypted, 0, packed, iv.length, encrypted.length);
        check(iv.length == 12, "凭据随机数长度异常");
        writeAtomic(credential, packed);
        return "A03 第一阶段通过：SQLite 事务提交和回滚成功，附件和加密样本已写入。"
                + "\n强制停止 JotLite 后重新打开「JotLite 验证」，点击「读取并验证」。";
    }

    String verify() throws Exception {
        String writer;
        try (Database database = new Database(context)) {
            writer = readNote(database.getReadableDatabase());
        }
        check(!PROCESS.equals(writer), "请先强制停止 JotLite，重新打开后再验证");
        check(Arrays.equals(ATTACHMENT, new AtomicFile(pending).readFully()), "待上传附件内容不一致");
        check(Arrays.equals(CACHED_ATTACHMENT, new AtomicFile(cache).readFully()), "缓存附件内容不一致");

        byte[] packed = credential.readFully();
        check(packed.length >= 28, "凭据样本格式错误");
        SecretKey key = readKey();
        check(key != null, "Android Keystore 验证密钥不存在");
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, Arrays.copyOfRange(packed, 0, 12)));
        byte[] plain = cipher.doFinal(packed, 12, packed.length - 12);
        try {
            check(SECRET.equals(new String(plain, StandardCharsets.UTF_8)), "凭据解密后内容不一致");
            check(!containsSecret(packed), "凭据文件发现明文");
            for (String suffix : new String[] {"", "-journal", "-wal", "-shm"}) {
                File file = context.getDatabasePath(DATABASE + suffix);
                if (file.isFile()) check(!containsSecret(new AtomicFile(file).readFully()), "SQLite 文件发现明文凭据");
            }
        } finally {
            Arrays.fill(plain, (byte) 0);
        }
        return "A03 通过：新进程读回中文 JSON、独立附件和 Keystore 加密样本。"
                + "\n凭据文件及 SQLite 样本文件未发现明文凭据。";
    }

    private static String readNote(SQLiteDatabase db) {
        try (Cursor cursor = db.query("notes", new String[] {"body", "process_token"},
                "id = ?", new String[] {"1"}, null, null, null)) {
            check(cursor.moveToFirst(), "请先写入 A03 样本");
            check(BODY.equals(cursor.getString(0)), "中文 JSON 内容不一致");
            return cursor.getString(1);
        }
    }

    private static SecretKey readKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return (SecretKey) store.getKey(ALIAS, null);
    }

    private static boolean containsSecret(byte[] bytes) {
        return new String(bytes, StandardCharsets.ISO_8859_1).contains(SECRET);
    }

    private static void writeAtomic(AtomicFile file, byte[] data) throws IOException {
        FileOutputStream stream = file.startWrite();
        try {
            stream.write(data);
            file.finishWrite(stream);
        } catch (IOException error) {
            file.failWrite(stream);
            throw error;
        }
        check(Arrays.equals(file.readFully(), data), "样本文件写入校验失败");
    }

    private static void check(boolean accepted, String message) {
        if (!accepted) throw new IllegalStateException(message);
    }

    private static final class Database extends SQLiteOpenHelper {
        Database(Context context) {
            super(context, DATABASE, null, 1);
        }

        @Override public void onCreate(SQLiteDatabase db) {
            db.execSQL("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL, process_token TEXT NOT NULL)");
        }

        @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
            throw new IllegalStateException("未知的验证数据库版本");
        }
    }
}
