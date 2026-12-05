// Trägt die Release-Signatur in das von Tauri erzeugte Android-Projekt ein
// (liest src-tauri/gen/android/keystore.properties). Wird im Release-Workflow aufgerufen,
// lokal nur nötig, wenn du selbst ein signiertes Release-APK bauen willst.
import { readFileSync, writeFileSync } from 'node:fs';

const file = 'src-tauri/gen/android/app/build.gradle.kts';
let s = readFileSync(file, 'utf8');
if (s.includes('keystore.properties')) process.exit(0);

if (!s.includes('import java.io.FileInputStream')) s = `import java.io.FileInputStream\n${s}`;
if (!s.includes('import java.util.Properties')) s = `import java.util.Properties\n${s}`;

s = s.replace(
  /android\s*\{/,
  `android {
    signingConfigs {
        create("release") {
            val props = Properties()
            val f = rootProject.file("keystore.properties")
            if (f.exists()) props.load(FileInputStream(f))
            keyAlias = props["keyAlias"] as String?
            keyPassword = props["keyPassword"] as String?
            storeFile = (props["storeFile"] as String?)?.let { file(it) }
            storePassword = props["storePassword"] as String?
        }
    }`
);
s = s.replace(/getByName\("release"\)\s*\{/, `getByName("release") {\n            signingConfig = signingConfigs.getByName("release")`);
writeFileSync(file, s);
console.log('Signatur eingetragen:', file);
