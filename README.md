# İskorpit NiFi

**Apache NiFi 2.x** için Android terminali ve CLI uygulaması. Arka planda kendi fotoğrafın var. Arayüz 6 dilde: 🇹🇷 Türkçe · 🇬🇧 English · 🇩🇪 Deutsch · 🇫🇷 Français · 🇮🇹 Italiano · 🇵🇱 Polski.

Apache NiFi bir Java 21 sunucu uygulamasıdır. Uygulama NiFi'yi telefona taşımaz; çalışan bir NiFi'ye REST API üzerinden bağlanır. NiFi'yi telefonda çalıştırmak istersen Termux köprüsü var.

## Özellikler
- **Terminal**
  - Telefonun gerçek Android kabuğu (`sh`): `ls`, `cd` (dizin hatırlanır), `ps`, `ping`, `getprop`, `ip` ve diğerleri.
  - Çalışan programa girdi gönderilebilir. `Ctrl+C` ile durdurulur.
  - Komut geçmişi, Tab ile tamamlama, hızlı tuş satırı.
  - Çıktıdaki kimliklere (UUID) dokununca kopyalanır ve yazdığın komuttaki `<...>` alanına eklenir.
- **NiFi CLI (uygulamanın içinde çalışır):** NiFi Toolkit'in `cli.sh` komutları REST API ile yeniden yazıldı. 49 `nifi` ve 7 `registry` alt komutu var:
  `pg-list`, `pg-status`, `pg-start`, `pg-stop`, `pg-create`, `pg-delete`, `pg-export`, `pg-enable-services`, `get-services`, `list-param-contexts`, `get-nodes`, `list-users`, `get-policy`…
  Ayrıca İskorpit eklentileri: `nifi status`, `processors`, `proc-start`, `proc-stop`, `connections`, `queue-drop`, `bulletins`, `search`, `history`, `diagnostics`.
  `./bin/cli.sh nifi …` biçimi ve `-u`, `-pgid`, `-ot json` gibi seçenekler de çalışır.
- **curl ve api:** `curl -k -H "Authorization: Bearer $TOKEN" $NIFI/nifi-api/flow/about` uygulamanın içinde çalışır.
  - `$NIFI` ve `$TOKEN` değişkenleri kendiliğinden dolar.
  - `/access/token` cevabındaki token otomatik kaydedilir.
  - `api GET /flow/status` aynı işi daha kısa yazmanın yolu.
- **Komut kütüphanesi (13 kategori, 142 komut):** Her komutun açıklaması 6 dilde. Kategoriler:
  - Hızlı başlangıç
  - NiFi CLI
  - Process Group
  - Processor ve kuyruk
  - Servis, parametre ve kullanıcı
  - Registry
  - REST (curl)
  - `nifi.sh` (start, stop, restart, status, run, set-single-user-credentials, diagnostics, status-history, cluster-status, decommission)
  - Yapılandırma ve log
  - Termux'ta NiFi kurulumu
  - Toolkit
  - Docker
  - Android/Linux kabuğu

  Her komut çalıştırılabilir, kopyalanabilir, düzenlenebilir ya da Termux'a gönderilebilir.
- **NiFi paneli:** bağlantı formu ve canlı akış durumu (çalışan, duran, geçersiz, kuyruk, thread). Process Group'lar tek dokunuşla başlatılır ya da durdurulur. Panelde bültenler (uyarı/hata) ve sistem bilgisi (heap, CPU, yük, çalışma süresi) de görünür.
- **Ayarlar:** dil, arka plan (İskorpit / Blackhat / galeriden kendi fotoğrafın), karartma, bulanıklık, yazı boyutu ve Termux kurulumu.

## APK nasıl alınır
1. Bu depoya yapılan her `push` sonrasında **Actions → NiFi APK** iş akışı kendiliğinden çalışır (yaklaşık 5 dk).
2. İş bitince **Releases** bölümünde `Iskorpit-NiFi.apk` görünür. Telefondan indirip kur. Gerekirse "Bilinmeyen kaynaklardan yükleme" iznini ver.

## NiFi'ye bağlanma
```
connect https://SUNUCU_IP:8443 kullanici sifre
nifi status
nifi pg-list
```
- NiFi 2.x varsayılan olarak `https://…:8443` adresinde çalışır ve kendinden imzalı sertifika kullanır. Bu yüzden **-k (insecure)** açık gelir.
- İlk açılışta NiFi'nin ürettiği kullanıcı adı ve şifre `logs/nifi-app.log` dosyasındadır: `grep -E "Generated (Username|Password)" logs/nifi-app.log`
- Telefondan erişmek için sunucuda iki ayar gerekir. Hazır komutları *Komutlar › Yapılandırma* bölümünde bulursun.
  - `nifi.web.https.host=0.0.0.0` (NiFi 2 varsayılan olarak yalnızca 127.0.0.1'i dinler)
  - `nifi.web.proxy.host=SUNUCU_IP:8443` ("invalid host header" hatası için)

## Termux'tan komut çalıştırma
Termux'u F-Droid'den kur. Ardından Termux'a bir kez şunu yapıştır:
```
mkdir -p ~/.termux && echo "allow-external-apps=true" >> ~/.termux/termux.properties && termux-reload-settings
```
"Termux" düğmesine ilk bastığında izin istenir, izin ver. Uygulama komutu gönderirken `NIFI_VER`, `NIFI_HOME`, `NIFI` ve `TOKEN` değişkenlerini kendisi ekler.

## Notlar
- Apache NiFi, Apache Software Foundation'ın ticari markasıdır. Bu uygulama resmî değildir.
- NiFi Registry, NiFi 3.0'da kaldırılmak üzere kullanımdan düşürüldü. Yeni kurulumlarda Git tabanlı Flow Registry istemcileri öneriliyor.
- İmza anahtarı (`app/nifi.keystore`) depoda duruyor. Böylece her yeni sürüm eskisinin üzerine kurulabiliyor. Ancak depo herkese açık olduğu için başkaları da aynı anahtarla APK imzalayabilir. APK'yı yalnızca kendi deponun Releases bölümünden indir.
