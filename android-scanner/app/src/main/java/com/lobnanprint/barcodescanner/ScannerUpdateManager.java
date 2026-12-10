package com.lobnanprint.barcodescanner;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Opt-in updater for official, permanently signed, sideload-distributed
 * Android scanner APKs. Never installs a debug-signed test APK or changes
 * the current app until Android has verified its signing identity.
 */
final class ScannerUpdateManager {
    interface Listener {
        void available(Update update);
        void status(String message);
        void error(String message);
    }

    static final class Update {
        final String version,tag,apkUrl,checksumUrl,apkName;
        Update(String version,String tag,String apkUrl,String checksumUrl,String apkName){
            this.version=version;this.tag=tag;this.apkUrl=apkUrl;
            this.checksumUrl=checksumUrl;this.apkName=apkName;
        }
    }

    private static final String GITHUB_REPO="raidsalha-lobnan/lobnanprintlocal";
    private static final String RELEASE_API=
        "https://api.github.com/repos/"+GITHUB_REPO+"/releases?per_page=40";
    static final int REQUEST_INSTALL_SOURCE=7034;
    private static final int MAX_LIST_BYTES=700000;
    private static final int MAX_SUM_BYTES=5000;
    private static final long MAX_APK_BYTES=120L*1024*1024;
    private final Activity activity;
    private final Listener listener;
    private volatile boolean busy=false;
    private File pendingApk;

    ScannerUpdateManager(Activity activity,Listener listener){
        this.activity=activity;this.listener=listener;
    }

    void check(boolean manual){
        if(busy)return;
        busy=true;
        if(manual)notifyStatus("جارٍ البحث عن إصدار جديد للتطبيق…");
        new Thread(()->{
            try{
                String current=activity.getPackageManager()
                    .getPackageInfo(activity.getPackageName(),0).versionName;
                JSONArray releases=new JSONArray(readText(RELEASE_API,MAX_LIST_BYTES));
                Update best=null;
                for(int i=0;i<releases.length();i++){
                    JSONObject release=releases.optJSONObject(i);
                    if(release==null||release.optBoolean("draft",true)||
                       release.optBoolean("prerelease",true))continue;
                    String tag=release.optString("tag_name","");
                    String version=ScannerVersion.fromTag(tag);
                    if(version==null||!ScannerVersion.isNewer(version,current))continue;
                    String apkName="Lobnan-Barcode-Scanner-"+version+".apk";
                    String assetPrefix="https://github.com/"+GITHUB_REPO+
                        "/releases/download/"+tag+"/";
                    String apkUrl="",sumUrl="";
                    JSONArray assets=release.optJSONArray("assets");
                    if(assets==null)continue;
                    for(int j=0;j<assets.length();j++){
                        JSONObject asset=assets.optJSONObject(j);
                        if(asset==null)continue;
                        String name=asset.optString("name","");
                        String url=asset.optString("browser_download_url","");
                        if(name.equals(apkName)&&url.equals(assetPrefix+apkName)&&
                           asset.optLong("size",0)>10000&&asset.optLong("size",0)<=MAX_APK_BYTES)
                            apkUrl=url;
                        if(name.equals("SHA256SUMS")&&url.equals(assetPrefix+"SHA256SUMS"))
                            sumUrl=url;
                    }
                    if(apkUrl.isEmpty()||sumUrl.isEmpty())continue;
                    if(best==null||ScannerVersion.isNewer(version,best.version))
                        best=new Update(version,tag,apkUrl,sumUrl,apkName);
                }
                final Update available=best;
                activity.runOnUiThread(()->{
                    if(activity.isFinishing()||activity.isDestroyed())return;
                    if(available!=null)listener.available(available);
                    else if(current.endsWith("-test"))listener.status(
                        "هذه نسخة اختبار. التحديث المباشر سيعمل بعد اعتماد إصدار Android موقّع بمفتاح ثابت.");
                    else listener.status(
                        "التطبيق محدث؛ لا يوجد إصدار رسمي أحدث متاح الآن.");
                });
            }catch(Exception ex){
                if(manual)notifyError("تعذر فحص التحديثات. تحقق من الإنترنت وأعد المحاولة.");
            }finally{busy=false;}
        },"scanner-update-check").start();
    }

    void downloadAndInstall(Update update){
        if(update==null||busy)return;
        busy=true;
        notifyStatus("جارٍ التحقق من ملف الإصدار "+update.version+" وتنزيله…");
        new Thread(()->{
            File temporary=null;
            try{
                String checksumManifest=readText(update.checksumUrl,MAX_SUM_BYTES);
                String expected=checksumFor(checksumManifest,update.apkName);
                if(expected==null)throw new IllegalStateException("Checksum missing");
                File dir=new File(activity.getFilesDir(),"scanner-updates");
                if(!dir.isDirectory()&&!dir.mkdirs())
                    throw new IllegalStateException("Private update directory unavailable");
                temporary=new File(dir,"scanner-update.part");
                File apk=new File(dir,"scanner-update.apk");
                if(temporary.exists()&&!temporary.delete())
                    throw new IllegalStateException("Old partial download");
                downloadFile(update.apkUrl,temporary,MAX_APK_BYTES);
                String actual=sha256(temporary);
                if(!expected.equalsIgnoreCase(actual))
                    throw new SecurityException("Update SHA-256 mismatch");
                checkUpdateIdentity(temporary);
                if(apk.exists()&&!apk.delete())
                    throw new IllegalStateException("Old APK cannot be replaced");
                if(!temporary.renameTo(apk))
                    throw new IllegalStateException("Cannot finalize downloaded APK");
                activity.runOnUiThread(()->{
                    if(activity.isFinishing()||activity.isDestroyed())return;
                    pendingApk=apk;
                    listener.status("تم التحقق من ملف التحديث "+update.version+". افتح موافقة Android لإكمال التثبيت.");
                    requestInstallation(apk);
                });
            }catch(SecurityException ex){
                if(temporary!=null)temporary.delete();
                notifyError("التحديث لا يطابق توقيع هذا التطبيق أو قيمة التحقق. لن يتم تثبيته. لا تحذف التطبيق أو القراءات المعلقة.");
            }catch(Exception ex){
                if(temporary!=null)temporary.delete();
                notifyError("تعذر تنزيل التحديث أو التحقق منه. سيبقى التطبيق الحالي والبيانات كما هما.");
            }finally{busy=false;}
        },"scanner-update-download").start();
    }

    void afterInstallPermission(){
        File file=pendingApk;
        if(file==null||!file.isFile())return;
        if(Build.VERSION.SDK_INT>=Build.VERSION_CODES.O&&
           !activity.getPackageManager().canRequestPackageInstalls()){
            notifyStatus("لم تُمنح صلاحية تثبيت التحديث. يمكنك تفعيلها من إعدادات Android ثم المحاولة.");
            return;
        }
        requestInstallation(file);
    }

    private void requestInstallation(File apk){
        if(Build.VERSION.SDK_INT>=Build.VERSION_CODES.O&&
           !activity.getPackageManager().canRequestPackageInstalls()){
            listener.status("يلزم السماح لماسح لبنان بتثبيت التحديثات من إعدادات Android.");
            Intent settings=new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:"+activity.getPackageName()));
            try{activity.startActivityForResult(settings,REQUEST_INSTALL_SOURCE);}
            catch(ActivityNotFoundException ex)
            {listener.error("تعذر فتح إعدادات التثبيت في هذا الهاتف.");}
            return;
        }
        try{
            Uri fileUri=FileProvider.getUriForFile(activity,
                activity.getPackageName()+".fileprovider",apk);
            Intent install=new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(fileUri,"application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(install);
        }catch(Exception ex){
            listener.error("تعذر فتح مثبت Android. بقي ملف التحديث محفوظًا ولم يُحذف التطبيق.");
        }
    }

    private void checkUpdateIdentity(File apk) throws Exception{
        PackageManager pm=activity.getPackageManager();
        int flags=Build.VERSION.SDK_INT>=Build.VERSION_CODES.P?
            PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
        PackageInfo incoming=pm.getPackageArchiveInfo(apk.getAbsolutePath(),flags);
        PackageInfo current=pm.getPackageInfo(activity.getPackageName(),flags);
        if(incoming==null||current==null||
           !activity.getPackageName().equals(incoming.packageName))
            throw new SecurityException("Package mismatch");
        long nextCode=Build.VERSION.SDK_INT>=Build.VERSION_CODES.P?
            incoming.getLongVersionCode():incoming.versionCode;
        long currentCode=Build.VERSION.SDK_INT>=Build.VERSION_CODES.P?
            current.getLongVersionCode():current.versionCode;
        if(nextCode<=currentCode)throw new SecurityException("Non-incrementing version");
        Signature[] incomingSignatures=signatures(incoming);
        Signature[] currentSignatures=signatures(current);
        if(incomingSignatures==null||currentSignatures==null||
           incomingSignatures.length!=1||currentSignatures.length!=1||
           !Arrays.equals(incomingSignatures[0].toByteArray(),
                          currentSignatures[0].toByteArray()))
            throw new SecurityException("APK signer differs from installed app");
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signatures(PackageInfo info){
        if(Build.VERSION.SDK_INT>=Build.VERSION_CODES.P)
            return info.signingInfo==null?null:info.signingInfo.getApkContentsSigners();
        return info.signatures;
    }

    private static String checksumFor(String lines,String fileName){
        String[] rows=lines.split("\\r?\\n");
        Pattern checksum=Pattern.compile("^([a-fA-F0-9]{64})\\s+\\*?(?:published/)?"+
            Pattern.quote(fileName)+"\\s*$");
        for(String row:rows){
            Matcher match=checksum.matcher(row.trim());
            if(match.matches())return match.group(1).toLowerCase(Locale.ROOT);
        }
        return null;
    }

    private static String sha256(File file)throws Exception{
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        try(InputStream in=new FileInputStream(file)){
            byte[] buffer=new byte[16384];int n;
            while((n=in.read(buffer))!=-1)digest.update(buffer,0,n);
        }
        StringBuilder out=new StringBuilder(64);
        for(byte b:digest.digest())out.append(String.format(Locale.ROOT,"%02x",b&255));
        return out.toString();
    }

    private static void downloadFile(String raw,File destination,long max)throws Exception{
        if(!raw.startsWith("https://github.com/"+GITHUB_REPO+"/releases/download/"))
            throw new SecurityException("Unapproved APK host");
        HttpURLConnection c=(HttpURLConnection)new URL(raw).openConnection();
        c.setConnectTimeout(10000);c.setReadTimeout(25000);
        c.setRequestProperty("User-Agent","LobnanScannerAndroid-Update/1");
        try{
            if(c.getResponseCode()!=200)throw new IllegalStateException("APK HTTP failure");
            if(!"https".equalsIgnoreCase(c.getURL().getProtocol()))
                throw new SecurityException("Insecure redirect");
            long count=0;byte[] buffer=new byte[16384];int n;
            try(InputStream in=c.getInputStream();FileOutputStream out=new FileOutputStream(destination)){
                while((n=in.read(buffer))!=-1){
                    count+=n;
                    if(count>max)throw new SecurityException("Oversized APK");
                    out.write(buffer,0,n);
                }
            }
            if(count<10000)throw new SecurityException("Invalid APK size");
        }finally{c.disconnect();}
    }

    private static String readText(String raw,int maxBytes)throws Exception{
        if(!raw.startsWith("https://api.github.com/repos/"+GITHUB_REPO+"/releases")&&
           !raw.startsWith("https://github.com/"+GITHUB_REPO+"/releases/download/"))
            throw new SecurityException("Untrusted update source");
        HttpURLConnection c=(HttpURLConnection)new URL(raw).openConnection();
        c.setConnectTimeout(8000);c.setReadTimeout(15000);
        c.setRequestProperty("Accept","application/vnd.github+json");
        c.setRequestProperty("User-Agent","LobnanScannerAndroid-Update/1");
        try{
            if(c.getResponseCode()!=200)throw new IllegalStateException("Release API unavailable");
            if(!"https".equalsIgnoreCase(c.getURL().getProtocol()))
                throw new SecurityException("Insecure release redirect");
            ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buffer=new byte[4096];
            int n;
            try(InputStream in=c.getInputStream()){
                while((n=in.read(buffer))!=-1){
                    if(out.size()+n>maxBytes)throw new SecurityException("Release response too large");
                    out.write(buffer,0,n);
                }
            }
            return out.toString("UTF-8");
        }finally{c.disconnect();}
    }

    private void notifyStatus(String message){
        activity.runOnUiThread(()->{
            if(!activity.isFinishing()&&!activity.isDestroyed())listener.status(message);
        });
    }
    private void notifyError(String message){
        activity.runOnUiThread(()->{
            if(!activity.isFinishing()&&!activity.isDestroyed())listener.error(message);
        });
    }
}
