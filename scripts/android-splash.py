"""Startbildschirm von Android an Kauz anpassen.

Android zeigt vor der App ein eigenes Startbild (ab Android 12 immer, mit App-Symbol). Danach
kommt die Ladeanimation von Kauz. Damit kein Symbol-Bild aufblitzt, bekommt das System-Startbild
nur die Papierfarbe ohne Symbol; die eigentliche Animation übernimmt sofort die App.
Läuft im Release-Build nach `tauri android init`.
"""
import glob, re, sys, os

RES = sys.argv[1] if len(sys.argv) > 1 else "src-tauri/gen/android/app/src/main/res"
PAPER = "#F2F3F1"
os.makedirs(f"{RES}/drawable", exist_ok=True)
with open(f"{RES}/drawable/kauz_splash_none.xml", "w") as f:
    f.write('<?xml version="1.0" encoding="utf-8"?>\n'
            '<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">\n'
            '  <solid android:color="@android:color/transparent"/>\n  <size android:width="1dp" android:height="1dp"/>\n</shape>\n')
ITEMS = (f'        <item name="android:windowBackground">{PAPER}</item>\n'
         f'        <item name="android:windowSplashScreenBackground">{PAPER}</item>\n'
         '        <item name="android:windowSplashScreenAnimatedIcon">@drawable/kauz_splash_none</item>\n'
         '        <item name="android:windowSplashScreenAnimationDuration">0</item>\n')
n = 0
for path in glob.glob(f"{RES}/values*/themes.xml"):
    s = open(path).read()
    # vorhandene gleichnamige Einträge entfernen (doppelte Attribute lehnt aapt ab)
    s = re.sub(r'\s*<item[^>]*name="android:(windowBackground|windowSplashScreen\w+)"[^<]*</item>', '', s)
    s2 = re.sub(r'(<style name="Theme\.[^"]*"[^>]*>\n)', lambda m: m.group(1) + ITEMS, s)
    if s2 != s:
        # tools:targetApi, damit ältere Android-Versionen die neuen Attribute ignorieren
        if 'xmlns:tools=' not in s2:
            s2 = s2.replace("<resources", '<resources xmlns:tools="http://schemas.android.com/tools"', 1)
        s2 = s2.replace('<item name="android:windowSplashScreen', '<item tools:targetApi="31" name="android:windowSplashScreen')
        open(path, "w").write(s2)
        n += 1
print(f"Startbild angepasst in {n} Datei(en)")
if n == 0:
    print("Hinweis: keine themes.xml gefunden, Android-Startbild bleibt Standard")
