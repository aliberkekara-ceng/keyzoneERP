# 0010 — Stok Bakiyesi Eşzamanlılık Kontrolü: Optimistic Locking (`version`) ve Yeniden Deneme (Retry) Politikası

**Durum:** Kabul edildi  
**Tarih:** 2026-11-23  
**Kapsam:** `inventory` modülü (`StockBalance`, `IssueStock`, `ReceiveStock`, `TransferStock`, `AdjustStock`, `ReserveStock`)

---

## Bağlam

Inventory modülünde `StockBalance` (`inventory.stock_balances`), bir `(tenant_id, warehouse_id, product_id)` üçlüsü için `stock_movements` tablosundaki hareketlerin güncel projeksiyonunu (`on_hand` ve `reserved`) tutar.

Aynı anda aynı depodaki aynı ürüne birden fazla stok çıkışı (`IssueStock`) veya hareket isteği geldiğinde iki kritik risk ortaya çıkar:
1. **Kayıp Güncelleme (Lost Update):** İki paralel işlemin aynı başlangıç bakiyesini (`on_hand = 10`) okuyup kendi düşümlerini yaparak birbirinin yazdığı değeri ezmesi.
2. **Negatif Stok İhlali:** `allowNegativeStock = false` olan bir depoda eşzamanlı çıkışların bakiyeyi `0`'ın altına düşürmesi veya rezerve edilmiş (`reserved`) stok miktarını ihlal etmesi.

`AGENTS.md` §6 ve §7 uyarınca her iş tablosunda `version` alanı bulunur ve stok düşümü gibi çekişmeli işlemlerde `Optimistic Locking (version)` veya `SELECT ... FOR UPDATE` ile birlikte açık bir yeniden deneme (retry) politikası tanımlanmalıdır.

---

## Karar

Stok bakiyesi (`StockBalance`) güncellemelerinde **`version` kolonuna dayalı İyimser Kilitleme (Optimistic Locking) + Uygulama Katmanında Sınırlı Yeniden Deneme (Bounded Retry with Jitter)** stratejisi seçilmiştir.

1. **Veritabanı / Repository Seviyesi (`PrismaStockRepository.saveBalance`):**
   - Yeni bakiye satırı oluşturulurken (`version = 1`) aynı anda başka bir transaction satırı oluşturmuşsa PostgreSQL `P2002` (Unique Constraint) hatası yakalanır ve `OptimisticLockError` olarak fırlatılır.
   - Mevcut bakiye satırı güncellenirken `UPDATE inventory.stock_balances SET on_hand = ..., reserved = ..., version = version + 1 WHERE tenant_id = ... AND warehouse_id = ... AND product_id = ... AND version = expectedVersion` sorgusu çalıştırılır.
   - Güncellenen satır sayısı `0` ise (`updated.count === 0`) başka bir transaction araya girmiş demektir; `OptimisticLockError` fırlatılır ve aktif `UnitOfWork` transaction'ı (`stock_movements` ve `outbox_events` kayıtları dahil) atomik olarak `ROLLBACK` edilir.

2. **Uygulama Katmanı Yeniden Deneme Politikası (`IssueStockHandler` vb.):**
   - `unitOfWork.execute(...)` bloğu `OptimisticLockError` fırlattığında handler hatayı yakalar ve işlemi (varsayılan maksimum deneme sınırına kadar, kısa jitter gecikmesiyle) yeniden başlatır.
   - Her yeni denemede veritabanından güncel `StockBalance` (`on_hand`, `reserved`, `version`) tekrar okunur ve domain kuralları (`balance.apply(...)`) yeniden çalıştırılır.
   - Eğer önceki paralel işlemler stoğu tüketmişse, yeni deneme güncel `on_hand` değerini görür ve `InsufficientStockError` / `InsufficientAvailableStockError` domain hatası dönerek yeniden denemeyi sonlandırır.

---

## Alternatifler

### Alternatif 1: Kötümser Satır Kilitleme (`SELECT ... FOR UPDATE` / Pessimistic Locking)
- **Nasıl çalışır:** Bakiye okunurken `SELECT * FROM inventory.stock_balances WHERE ... FOR UPDATE` ile satır transaction sonuna kadar veritabanı seviyesinde kilitlenir.
- **Neden elendi:**
  - B2B ERP iş yüklerinde (B2C flaş satış / bilet sistemlerinin aksine) aynı milisaniyede aynı depodaki aynı ürüne onlarca kullanıcının yüklenmesi nadirdir; çoğu işlem çakışmasız tamamlanır.
  - `FOR UPDATE` kullanımı Prisma'nın tip güvenli sorguları yerine ham SQL (`$queryRaw`) gerektirir ve çoklu ürün/depo işlemlerinde kilit sırası dikkatle yönetilmezse veritabanı kilitlenmelerine (deadlock) yol açabilir.
  - Halihazırda tüm tablolarda ve entity'lerde `version` alanı ve `OptimisticLockError` altyapısı mevcuttur.

### Alternatif 2: Yeniden Denemesiz (Fail-Fast) Optimistic Locking
- **Nasıl çalışır:** İlk `version` çakışmasında hiçbir retry yapmadan doğrudan istemciye hata dönülür.
- **Neden elendi:** Depoda yeterli stok varken (ör. stok 30 iken aynı anda gelen iki geçerli çıkış isteğinde) ikinci isteğin stok yetersizliği yerine teknik çakışma hatasıyla reddedilmesi kullanıcı deneyimini ve arka plan entegrasyonlarını bozar.

---

## Sonuçlar

### Artıları
- Veritabanında okuma sırasında satır kilidi tutulmaz; çakışmasız normal ERP akışlarında sıfır kilit maliyetiyle çalışır.
- Repository arayüzü (`StockRepositoryPort`) ve domain modeli saf kalır; SQL kilit ifadeleri (`FOR UPDATE`) port tasarımına sızmaz.
- Eşzamanlı çıkışlarda transaction rollback + retry sayesinde ne çift/hayalet hareket (`stock_movements`) ne de hayalet outbox event'i oluşur; bakiye asla kural dışı negatife düşmez.

### Eksileri ve İleride Maliyeti
- Çok yüksek eşzamanlı çakışma anlarında (ör. aynı ürüne aynı milisaniyede 50 paralel istek) kaybeden denemeler rollback olup yeniden deneneceği için veritabanına ek `SELECT` ve iptal edilen `INSERT` maliyeti oluşur.
- İleride belirli bir kiracıda veya entegrasyonda tek bir ürün üzerinde aşırı yüksek eşzamanlılık (hot-spot) gözlemlenirse, yalnızca `PrismaStockRepository` içinde port arayüzü değiştirilmeden `FOR UPDATE` desteğine geçilebilir.
