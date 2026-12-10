package com.lobnanprint.barcodescanner;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Only official scanner-android-vMAJOR.MINOR.PATCH tags qualify. */
final class ScannerVersion {
    private static final Pattern TAG = Pattern.compile(
        "^scanner-android-v([0-9]{1,3})\\.([0-9]{1,3})\\.([0-9]{1,4})$");
    private static final Pattern NAME = Pattern.compile(
        "^([0-9]{1,3})\\.([0-9]{1,3})\\.([0-9]{1,4})$");

    static String fromTag(String tag) {
        if (tag == null) return null;
        Matcher matcher=TAG.matcher(tag);
        if (!matcher.matches()) return null;
        return matcher.group(1)+"."+matcher.group(2)+"."+matcher.group(3);
    }

    static boolean isNewer(String candidate,String installed) {
        int[] a=parse(candidate),b=parse(installed);
        if (a == null || b == null) return false;
        for(int i=0;i<3;i++){
            if(a[i]>b[i])return true;
            if(a[i]<b[i])return false;
        }
        return false;
    }

    private static int[] parse(String text){
        if(text==null)return null;
        Matcher m=NAME.matcher(text);
        if(!m.matches())return null;
        try{return new int[]{
            Integer.parseInt(m.group(1)),
            Integer.parseInt(m.group(2)),
            Integer.parseInt(m.group(3))
        };}
        catch(NumberFormatException ex){return null;}
    }

    private ScannerVersion(){}
}
