# Yazboz — Çevrimdışı Takım Puan Takibi (PWA)

Masa ve kart oyunları (101 Okey, Eşli Batak, Pişti, King, Uno vb.) için sıfır bağımlılıklı, **%100 çevrimdışı (offline-first)** çalışan, mobil öncelikli ve tam responsive Progressive Web App.

Hedef yayın adresi: **`https://enessivil.github.io/yazboz/`**

## Özellikler

- **Mobil Klavye Dostu `+/−` Girişi:** Her takım kartında büyük dokunsal `+ / −` işaret değiştirme tuşu, hızlı puan çipleri (`+10`, `+25`, `+50`, `+100` / negatif karşılıkları), virgüllü sayı (`-5,5`) ve anlık ifade (`100-20`) desteği.
- **Tam Çevrimdışı (Offline PWA):** Service Worker (`sw.js`) ile ilk açılışta tüm dosyalar önbelleğe alınır; uçak modunda dahi sorunsuz çalışır.
- **Ana Ekrana Kısayol (A2HS):** Android/Chrome için tek tıkla kurulum, iOS Safari için yerleşik adım adım kurulum rehberi ve maskable uygulama ikonları.
- **Akıllı Yerel Veri Motoru:** IndexedDB + LocalStorage yedekli kalıcı depolama, sınırsız geri/ileri alma (`Ctrl+Z` / `Ctrl+Y`), el düzenleme/silme, otomatik **Maç Arşivi** ve JSON yedek indirme/yükleme.
- **Oyun Modları & Analiz:** 2–4 takım/oyuncu desteği, **Yüksek Kazanır** / **Düşük Kazanır (101 Okey)** kuralı, opsiyonel hedef puan, canlı SVG skor grafiği, ekranı açık tutma (Wake Lock) ve WhatsApp/Telegram formatında tek tıkla skor paylaşımı.
- **3 Tema:** Liquid Glass (Varsayılan), AMOLED (Simsiyah) ve Porselen (Gündüz).

## GitHub Pages ile Yayınlama (`enessivil.github.io/yazboz`)

Bu klasör derleme (build) gerektirmez; doğrudan statik olarak yayınlanır.

1. GitHub'da **`yazboz`** adında yeni (Public) bir repository oluştur.
2. Bu klasörde terminali açıp dosyaları gönder:

```bash
git init
git add .
git commit -m "feat: initial release of Yazboz PWA"
git branch -M main
git remote add origin https://github.com/enessivil/yazboz.git
git push -u origin main
```

3. GitHub repo sayfasında **Settings → Pages → Build and deployment**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` / `/ (root)` → **Save**

Birkaç dakika içinde **`https://enessivil.github.io/yazboz/`** adresinde canlı olacaktır.

> Tüm dosya yolları göreceli (`./`) tanımlandığı için repoya `yazboz` dışında başka bir isim versen bile (`enessivil.github.io/<istedigin-isim>`) tek satır kod değiştirmeden çalışır.
