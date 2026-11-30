<div align="center">

<img src="https://raw.githubusercontent.com/TaskStudios/buhar-releases/main/icon.png" width="96" alt="">

# Buhar

**Oyununu Steam'e tek tıkla yükle, her sürümü kayıt altında tut.**

[![Son sürüm](https://img.shields.io/github/v/release/TaskStudios/buhar-releases?label=s%C3%BCr%C3%BCm&color=3fb950)](https://github.com/TaskStudios/buhar-releases/releases/latest)
[![İndirme](https://img.shields.io/github/downloads/TaskStudios/buhar-releases/total?label=indirme&color=58a6ff)](https://github.com/TaskStudios/buhar-releases/releases)
![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4)

### [⬇ Buhar'ı indir](https://github.com/TaskStudios/buhar-releases/releases/latest)

</div>

---

Buhar, Steamworks'ün komut satırı aracı **steamcmd** için sade bir masaüstü uygulamasıdır. VDF betikleri yazmadan, konsolla uğraşmadan build'ini Steam'e yüklersin; hangi sürümün ne zaman, hangi dala, hangi BuildID ile gittiğini de unutmazsın.

## Neler yapar

- **Tek tıkla yükleme**: Oyununu bir kez tanıt (App ID, depot, klasör), sonra sadece sürüm numarasını yazıp yükle.
- **Canlı ilerleme**: Tarama ve yükleme yüzdesi, hız ve *yaklaşık kaç dakika kaldığı*.
- **Sürüm geçmişi**: Her yükleme; sürüm, not, dal, BuildID, süre ve tam steamcmd günlüğüyle saklanır. Aranabilir.
- **Sürüm önerisi**: Son sürüme ve git commit'lerine bakıp bir sonraki numarayı önerir.
- **Dal (branch) desteği**: `beta` gibi dallara doğrudan canlıya al, ya da önizleme ile hiçbir şey yüklemeden dene.
- **Steamworks SDK**: Kurulu SDK ve steamcmd sürümünü gösterir, tek tıkla günceller.
- **Arka planda çalışır**: Tepside bekler, yükleme bitince bildirim verir; `Ctrl+Alt+B` ile her yerden açılır.
- **Kendini günceller**: Yeni sürümler otomatik iner; yükleme sürerken asla yeniden başlatmaz.
- **Kişiselleştirilebilir**: Temalar, vurgu rengi, yazı boyutu ve yoğunluk.

## Kurulum

1. [Son sürüm](https://github.com/TaskStudios/buhar-releases/releases/latest) sayfasından **`Buhar-Setup-x.y.z.exe`** dosyasını indir.
2. Çalıştır. Yönetici izni istemez; Başlat menüsüne ve masaüstüne kısayol ekler.
3. Windows *"Bilgisayarınız korundu"* derse: **Ek bilgi → Yine de çalıştır**. (Uygulama imzasız olduğu için bu uyarı çıkar.)

## İlk açılış

1. **Ayarlar → Genel**: Steam kullanıcı adını yaz. `steamcmd.exe` genelde kendiliğinden bulunur; bulunamazsa Steamworks SDK içindeki `tools/ContentBuilder/builder` klasöründen göster.
2. **Steam girişi**: Sağ üstteki düğmeye bas, açılan pencerede şifreni ve Steam Guard kodunu bir kez gir. Buhar şifreni görmez ve saklamaz; oturumu steamcmd hatırlar.
3. **Oyun ekle**: App ID'yi, depot ID'yi ve build klasörünü gir.
4. Sürüm numarasını yaz, **Yükle**.

> Hesabının Steamworks'te ilgili uygulama için *Edit App Metadata* ve *Publish App Changes To Steam* izinleri olmalı.

## Sık sorulanlar

<details>
<summary><b>Güncellemeleri nasıl alırım?</b></summary>

Hiçbir şey yapmana gerek yok. Buhar açılışta ve 4 saatte bir yeni sürüm arar, arka planda indirir ve hazır olunca haber verir. Hemen denetlemek için **Ayarlar → Güncellemeler → Şimdi denetle**.
</details>

<details>
<summary><b>Verilerim nerede?</b></summary>

Oyunların, sürüm geçmişin ve günlükler yalnızca kendi bilgisayarında, `%APPDATA%\Buhar` klasöründe durur. Hiçbir yere gönderilmez. Ekip arkadaşlarının her biri kendi listesini tutar.
</details>

<details>
<summary><b>"Giriş gerekli" ya da "Invalid Password" hatası alıyorum.</b></summary>

steamcmd'nin hatırladığı oturum düşmüş. **Steam girişi** ile bir kez daha giriş yap, sonra yüklemeyi yeniden başlat.
</details>

<details>
<summary><b>Yükleme neden uzun sürüyor?</b></summary>

Steam yalnızca değişen dosyaları yükler, ama önce bunu anlamak için tüm build klasörünü tarar. Büyük oyunlarda tarama birkaç dakika sürebilir. Kalan süre, ilk yüklemeden sonra daha isabetli tahmin edilir.
</details>

<details>
<summary><b>Nasıl kaldırırım?</b></summary>

**Ayarlar → Uygulamalar → Buhar → Kaldır**. Verilerin `%APPDATA%\Buhar` içinde kalır; tamamen silmek istersen o klasörü de sil.
</details>

---

<div align="center"><sub>TaskStudios</sub></div>
