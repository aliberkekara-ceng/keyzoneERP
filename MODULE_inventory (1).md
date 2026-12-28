# MODULE: Inventory (Stok Yönetimi)

> **Konum önerisi:** `docs/modules/inventory/MODULE.md`
> **Bağlı olduğu dosya:** `AGENTS.md` (genel kurallar). Çelişkide AGENTS.md'nin güvenlik/mimari kuralları önceliklidir.
> **Bu dosya iki şey yapar:** (1) modülün ne olduğunu tanımlar, (2) AI'ın modülü **adım adım, açıklayarak** geliştirmesini zorunlu kılar.

---

## 0. AI İÇİN ÇALIŞMA PROTOKOLÜ (ÖNCE BUNU OKU)

### Altın kurallar
1. **Tek seferde tüm modülü yazma.** Her yanıtta **yalnızca bir adım** (Step) uygula.
2. **"Adım" demek "tek bir komut ya da tek bir dosya/dosya grubu" demektir — kurulum dahil, istisnasız.** `npm/pnpm install`, `nest new`, `npx create-next-app`, `prisma init`, bir config dosyası yazmak gibi her kurulum eylemi **kendi başına bir adımdır**. "Kurulumu yap" diye tek adımda beş komutu art arda çalıştırmak **yasaktır**, Step büyüklüğü fark etmeksizin.
3. **Bir yanıt = en fazla bir terminal komutu VEYA birbirinden ayrılmayan küçük bir dosya grubu.** Örnek: `package.json` ve ona ait `.gitignore` birlikte sayılır; ama "paket kurulumu" + "Prisma init" + "klasör oluşturma" asla aynı yanıtta olmaz.
4. **Adım bitince DUR.** Sonraki adıma/komuta geçme; kullanıcı açıkça `devam` (veya düzeltme) diyene kadar bekle. Terminalin "başarılı" çıktısı dahi otomatik geçiş için gerekçe değildir.
5. **Önce açıkla, sonra yaz/çalıştır.** Komut çalıştırmadan veya kod yazmadan önce: ne yapılacağını, neden bu seçimin yapıldığını, alternatifleri ve bu komutun sistemde ne değiştireceğini anlat. Komut çalıştırmadan önce onay bekle.
6. **Kapsam dışına çıkma.** Mevcut adımda listelenmeyen dosya/komut/özellik ekleme. Gerekli görürsen önce öner, onay iste.
7. **Belirsizlik varsa sor.** İş kuralı veya kurulum tercihi (paket yöneticisi, sürüm, klasör adı vb.) eksikse varsayım yapma; sor (bkz. §10 Açık Sorular).
8. **Her adım kendi içinde doğrulanabilir bitmeli.** "Çalıştı mı?" sorusuna evet denebilecek somut bir kontrol (komut çıktısı, dosya var mı, derleniyor mu) olmadan adım kapanmaz.
9. **Her adımın sonunda ilerleme tablosunu (§12) güncelle** ve bir sonraki **tek** aksiyonu tek cümleyle söyle.

### Her adım yanıtının zorunlu formatı

```
## Step N — <başlık>

### 1. Amaç
Bu adımda ne inşa ediyoruz, modülün büyük resminde yeri ne?

### 2. Neden böyle? (Öğrenme notu)
Seçilen pattern/kavram, alternatifleri ve neden elendikleri. (2–6 cümle)

### 3. Oluşturulacak / değişecek dosyalar
Dosya yollarının listesi (yeni/değişen ayrımıyla).

### 4. Kod
Dosya dosya, yorumlar "ne" değil "neden" odaklı.

### 5. Testler
Yazılan testler ve ne doğruladıkları. Çalıştırma komutu.

### 6. Kontrol listesi
Adımın "Kabul Kriterleri" maddeleri ✅/❌ ile.

### 7. Dikkat / Sık yapılan hatalar
Bu adımda öğrencinin düşebileceği tuzaklar.

### 8. Sıradaki adım
Step N+1'in tek cümlelik özeti + "Devam etmek için `devam` yaz."
```

### Yasaklar
- ❌ Birden fazla adımı birleştirmek ("hızlı olsun diye hepsini yazdım")
- ❌ **Birden fazla terminal komutunu art arda/arka arkaya çalıştırmak** (örn. `pnpm init && pnpm add ... && npx prisma init`). Her komut ayrı yanıt, ayrı onay.
- ❌ "Kurulum" veya "konfigürasyon" gibi genel bir Step'i otomatik olarak alt adımlara **kendi kafasına göre** bölüp hepsini peş peşe yürütmek. Alt adımlara bölme §13/Step 0'daki gibi **önceden tanımlı ve onaylı** olmalı.
- ❌ Test yazmadan adımı bitmiş saymak
- ❌ Açıklamasız kod bloğu veya açıklamasız komut çalıştırmak
- ❌ Onay almadan §3'teki sınırları, §4'teki domain kararlarını veya §6'daki veri modelini değiştirmek
- ❌ Henüz yazılmamış modüllere (Sales, Purchasing, Accounting) bağımlılık kurmak
- ❌ "Zaten yapmışken bitireyim" mantığıyla devam etmek — plan dışına çıkıldığının fark edilmesi, **hemen durma ve kullanıcıya bildirme** gerekçesidir, devam gerekçesi değildir.

### Eğer plan dışına çıkıldıysa (kurtarma protokolü)
AI, kendisinin (ya da önceki bir yanıtın) birden fazla adımı/komutu tek seferde yürüttüğünü fark ederse:
1. Hemen durur, **ne yapıldığını dürüstçe listeler** (hangi komutlar çalıştı, hangi dosyalar oluştu).
2. Bunlardan hangilerinin plana uygun, hangilerinin "fazladan/erken" olduğunu ayırır.
3. Fazladan olanı **geri almayı önerir** (dosyayı silme/komutu geri alma adımı dahil) veya kullanıcı "kalsın" derse bunu ilerleme tablosuna ve karar günlüğüne **not düşerek** kabul eder.
4. Kullanıcıdan onay almadan hiçbir geri alma/silme işlemi yapmaz.
5. Sonrasında protokole kaldığı **doğru** adımdan, tek adım kuralına uyarak devam eder.

---

## 1. Modülün Amacı

Inventory modülü, hangi ürünün hangi depoda **ne kadar** olduğunu **güvenilir ve denetlenebilir** şekilde tutar. Stok bakiyesi doğrudan güncellenen bir sayı değil, **değiştirilemez hareketlerin (ledger) sonucudur**.

**Bu modülü öğrenme açısından referans modül yapan şeyler:** hareket tabanlı veri modeli, eşzamanlılık kontrolü, outbox ile event yayınlama, CQRS-lite, tenant izolasyonu, modül sınırı yönetimi.

---

## 2. Kapsam

### Kapsam içi (v1)
- Depo tanımı ve yönetimi
- Stok girişi, çıkışı, depolar arası transfer, sayım düzeltmesi
- Stok bakiyesi sorgulama (eldeki, rezerve, kullanılabilir)
- Hareket geçmişi sorgulama
- Stok rezervasyonu ve serbest bırakma
- Domain event'lerin yayınlanması
- Negatif stok politikası (depo bazlı)

### Kapsam dışı (v1)
- Parti/seri/lot takibi, son kullanma tarihi
- Depo içi raf/lokasyon yönetimi
- Maliyetlendirme (FIFO/ağırlıklı ortalama), stok değerleme → ileride Accounting ile
- Üretim/reçete (BOM)
- Barkod/mobil el terminali
- Satış/satın alma belgeleri (başka modüllerin işi)

---

## 3. Modül Sınırı ve Bağımlılıklar

- **Bağımlı olduğu modüller:** Yok (yalnız Platform/shared kernel: auth, tenant context, outbox, `Result`, `Clock`).
- **Catalog bağımlılığı:** Henüz yazılmadı. Ürün, Inventory için **opak bir `ProductId`'dir** (UUID). Ürün varlığı doğrulaması `ProductLookupPort` ile yapılır; v1'de bu port için **geçici stub adapter** kullanılır (her ID geçerli). Catalog yazılınca adapter gerçeğiyle değiştirilir.
- **Bu modüle bağımlı olacaklar (ileride):** Sales, Purchasing, Accounting. Onlar Inventory'nin **public API** ve **event**'lerini kullanır; Inventory onları **bilmez**.
- **Veritabanı:** PostgreSQL şeması `inventory`. Başka modül tablolarına **yabancı anahtar yok**; `product_id`, `tenant_id` düz referanstır.

### Public API (`index.ts` ile dışa açılan tek yüzey)
- `InventoryFacade`
  - `getAvailableQuantity(tenantId, warehouseId, productId): Promise<Quantity>`
  - `reserveStock(command): Promise<Result<ReservationId>>`
  - `releaseReservation(reservationId): Promise<Result<void>>`
- Event tipleri (aşağıdaki §5)
- Paylaşılan DTO tipleri (`packages/contracts` üzerinden)

> `domain/`, `application/` iç detayları, repository'ler ve Prisma modelleri **dışarı açılmaz**.

---

## 4. Domain Modeli

### Ortak dil (Glossary)
| İngilizce (kod) | Türkçe | Anlam |
|---|---|---|
| Warehouse | Depo | Stokun tutulduğu yer |
| StockMovement | Stok hareketi | Değiştirilemez tek bir giriş/çıkış kaydı |
| StockBalance | Stok bakiyesi | Bir depo+ürün için hareketlerden türetilen güncel miktar |
| OnHand | Eldeki miktar | Fiziksel olarak depoda bulunan |
| Reserved | Rezerve miktar | Bir siparişe ayrılmış, henüz çıkmamış |
| Available | Kullanılabilir | `OnHand − Reserved` |
| Reservation | Rezervasyon | Belirli miktarın bir referansa (ör. sipariş) ayrılması |
| Adjustment | Düzeltme | Sayım farkı nedeniyle yapılan hareket |
| Reversal | Ters kayıt | Hatalı hareketi iptal eden karşı hareket |

### Aggregate'ler
1. **Warehouse** (aggregate root)
   - Alanlar: `id`, `tenantId`, `code` (benzersiz, tenant içinde), `name`, `isActive`, `allowNegativeStock` (varsayılan `false`)
   - Davranışlar: `create`, `rename`, `deactivate`, `activate`, `changeNegativeStockPolicy`
   - Invariant: Pasif depoya hareket işlenemez. `code` oluşturulduktan sonra değişmez.

2. **StockBalance** (aggregate root; bir `(tenantId, warehouseId, productId)` üçlüsü başına tek kayıt)
   - Alanlar: `onHand`, `reserved`, `version`
   - Davranışlar: `apply(movement)`, `reserve(qty)`, `releaseReservation(qty)`
   - Invariant'lar: `reserved ≥ 0`, `reserved ≤ onHand` (rezerve fiziksel stoku aşamaz), negatif `onHand` yalnızca depo politikası izin veriyorsa.

3. **StockMovement** (**append-only** kayıt; güncellenmez/silinmez)
   - Alanlar: `id`, `type`, `warehouseId`, `productId`, `quantity` (**her zaman pozitif**; yön `type`'tan gelir), `occurredAt`, `reference` (kaynak belge, opsiyonel), `reversesMovementId` (opsiyonel), `createdBy`, `note`
   - Tipler: `RECEIPT`, `ISSUE`, `TRANSFER_OUT`, `TRANSFER_IN`, `ADJUSTMENT_IN`, `ADJUSTMENT_OUT`
   - Düzeltme = **ters hareket** (`reversesMovementId` dolu). Aynı hareket iki kez tersine çevrilemez.

4. **Reservation** (aggregate root)
   - Alanlar: `id`, `warehouseId`, `productId`, `quantity`, `reference` (ör. sipariş ID), `status` (`ACTIVE | RELEASED | CONSUMED`), `expiresAt` (opsiyonel)
   - Durum geçişleri: `ACTIVE → RELEASED`, `ACTIVE → CONSUMED`. Diğer geçişler domain hatasıdır.

### Value Object'ler
- `Quantity` — ondalıklı değer (`Decimal`) + ölçü birimi kodu; negatif olamaz; toplama/çıkarma aynı birimde izinli. *(Başta `inventory/domain` içinde yaşar; ikinci bir modül ihtiyaç duyunca shared kernel'e taşınır: "üç kural / ihtiyaç doğunca taşı".)*
- `WarehouseCode` — biçim doğrulamalı (ör. `^[A-Z0-9-]{2,20}$`), büyük harfe normalize.
- `MovementReference` — `{ type: string, id: string }` (ör. `SALES_ORDER`, uuid).

### Domain Hataları
`WarehouseInactiveError`, `InsufficientStockError`, `InsufficientAvailableStockError`, `InvalidQuantityError`, `MovementAlreadyReversedError`, `InvalidReservationTransitionError`, `DuplicateWarehouseCodeError`, `UnitMismatchError`.

---

## 5. Domain Event'ler (Outbox ile yayınlanır)

| Event | Ne zaman | Taşıdığı veri (özet) |
|---|---|---|
| `WarehouseCreated` / `WarehouseDeactivated` | Depo yaşam döngüsü | warehouseId, code |
| `StockReceived` | Giriş | movementId, warehouseId, productId, qty, reference |
| `StockIssued` | Çıkış | aynı |
| `StockTransferred` | Transfer tamamlandı | fromWarehouseId, toWarehouseId, productId, qty |
| `StockAdjusted` | Düzeltme | movementId, direction, qty, reason |
| `StockReserved` | Rezervasyon | reservationId, productId, qty, reference |
| `StockReservationReleased` | Serbest bırakma | reservationId |
| `StockReservationConsumed` | Çıkışla tüketildi | reservationId, movementId |

Kural: Event'ler iş verisiyle **aynı transaction'da** outbox'a yazılır; handler'lar idempotent'tir.

---

## 6. Veri Modeli (PostgreSQL şema: `inventory`)

> Her tabloda: `tenant_id`, `created_at`, `updated_at`, RLS politikası. Para yok; miktarlar `NUMERIC(19,4)`.

| Tablo | Önemli kolonlar | Notlar |
|---|---|---|
| `warehouses` | id, tenant_id, code, name, is_active, allow_negative_stock, version | `UNIQUE(tenant_id, code)` |
| `stock_movements` | id, tenant_id, type, warehouse_id, product_id, quantity, unit_code, occurred_at, reference_type, reference_id, reverses_movement_id, created_by, note | **Append-only**; UPDATE/DELETE'i engelleyen trigger; index: `(tenant_id, warehouse_id, product_id, occurred_at DESC)` |
| `stock_balances` | tenant_id, warehouse_id, product_id, on_hand, reserved, version | PK `(tenant_id, warehouse_id, product_id)`; hareketle **aynı transaction'da** güncellenir |
| `reservations` | id, tenant_id, warehouse_id, product_id, quantity, reference_type, reference_id, status, expires_at, version | index: `(tenant_id, reference_type, reference_id)` |

Tasarım notu: `stock_balances` bir **projeksiyondur**; doğruluk kaynağı `stock_movements`'tır. Tutarlılık kontrolü için "bakiye = hareket toplamı" doğrulama sorgusu/testi bulunur.

---

## 7. Kullanım Senaryoları (Command / Query)

**Commands:** `CreateWarehouse`, `RenameWarehouse`, `DeactivateWarehouse`, `ReceiveStock`, `IssueStock`, `TransferStock`, `AdjustStock`, `ReverseMovement`, `ReserveStock`, `ReleaseReservation`, `ConsumeReservation`

**Queries:** `ListWarehouses`, `GetWarehouse`, `GetStockBalance`, `ListStockBalances` (filtre: depo, ürün, sadece-pozitif), `ListStockMovements` (cursor pagination, tarih/tip/ürün filtresi), `GetMovementHistoryForProduct`

**İzinler (permission):** `inventory.warehouse.read|manage`, `inventory.stock.read|receive|issue|transfer|adjust|reserve`

---

## 8. Kritik İş Kuralları

1. Hareket `quantity > 0` olmalı; yön tipten gelir.
2. Çıkış/transfer-out/adjustment-out, `allowNegativeStock=false` ise **eldeki miktarı aşamaz**.
3. Rezervasyon yalnızca **kullanılabilir** (`onHand − reserved`) miktar kadar yapılabilir.
4. Transfer = **tek transaction'da iki hareket** (OUT + IN); biri başarısızsa ikisi de geri alınır.
5. Aynı `(warehouse, product)` bakiyesine eşzamanlı işlemler **kaybolan güncelleme** üretmemeli (bkz. Step 10).
6. Hareketler değiştirilemez; hata düzeltmesi yalnızca ters hareketle.
7. Pasif depoya yeni hareket/rezervasyon yok; mevcut geçmiş okunabilir kalır.
8. Ölçü birimi uyuşmazlığı domain hatasıdır (v1'de birim dönüşümü yok).
9. Aynı idempotency anahtarıyla gelen tekrar istek çift hareket üretmez.

---

## 9. Mimari Derinlik

**Çekirdek modül → tam katmanlı** (domain / application / infrastructure / presentation), CQRS-lite.

```
modules/inventory/
├── index.ts
├── inventory.module.ts
├── README.md
├── domain/
│   ├── entities/            # warehouse, stock-balance, stock-movement, reservation
│   ├── value-objects/       # quantity, warehouse-code, movement-reference
│   ├── events/
│   ├── services/            # stock-policy (negatif stok kuralı vb.)
│   └── errors/
├── application/
│   ├── commands/            # <use-case>/<name>.command.ts + .handler.ts
│   ├── queries/
│   ├── ports/               # warehouse.repository, stock.repository, product-lookup.port ...
│   ├── event-handlers/
│   └── inventory.facade.ts
├── infrastructure/
│   ├── persistence/         # prisma repository'leri + mapper'lar
│   ├── read-models/         # raw SQL / view okuma
│   └── adapters/            # product-lookup.stub.adapter.ts
└── presentation/
    └── http/                # controller, request/response DTO, permission guard
```

---

## 10. Açık Sorular (Kullanıcıya sorulacak; cevaplanmadan ilgili adım başlamaz)

| # | Soru | İlgili adım | Varsayılan öneri |
|---|---|---|---|
| Q1 | Negatif stok varsayılan olarak kapalı mı? | Step 3 | Kapalı, depo bazlı açılabilir |
| Q2 | Ondalıklı miktar (ör. 2.5 kg) destekleniyor mu? | Step 1 | Evet, `NUMERIC(19,4)` |
| Q3 | Rezervasyon süresi dolunca otomatik serbest bırakılsın mı? | Step 15 | v1'de hayır; alan var, job sonra |
| Q4 | Geçmiş tarihli (backdated) hareket girilebilsin mi? | Step 9 | Evet ama izin gerektirir, kapalı dönemde hayır |
| Q5 | `Quantity` birim kodları serbest metin mi, tanımlı liste mi? | Step 1 | v1'de basit string kod; Catalog ile doğrulanır |

AI, ilgili adıma gelince bu soruyu kullanıcıya sorar, cevabı §11'e yazar.

---

## 11. Karar Günlüğü (AI doldurur)

| Tarih | Karar | Gerekçe | ADR |
|---|---|---|---|
| 2026-11-02 | Q2: Ondalıklı miktar (Decimal / NUMERIC 19,4) kabul edildi | Hassas stok takibi (kg, metre vb.) için zorunlu | — |
| 2026-11-02 | Q5: Ölçü birimi kodları v1'de normalize string (KG, ADET vb.) | Catalog modülü gelene kadar basit tutma (YAGNI) | — |
| 2026-11-05 | Q1: Negatif stok varsayılan kapalı; depo bazlı açılabilir | Finansal ve fiziksel stok tutarlılığı için güvenli varsayılan | — |
| 2026-11-06 | Reversal tipleri: `RECEIPT` tersi `ADJUSTMENT_OUT`, `ISSUE` tersi `ADJUSTMENT_IN` yapıldı | Satış ve satınalma raporlarının hata iptalleriyle kirlenmesini engellemek; düzeltmeleri izole etmek | — |
| 2026-11-12 | Her Aggregate Root için ayrı Repository Portu (`WarehouseRepositoryPort`, `StockRepositoryPort`, `ReservationRepositoryPort`) | Saf DDD kuralı (1 Aggregate Root = 1 Repository) ve Tek Sorumluluk İlkesi (SRP) | — |
| 2026-11-17 | Q4: Geçmiş tarihli (`occurredAt`) stok hareketi opsiyonel; geçmiş tarih için `inventory.stock.backdate` izni zorunlu, ileri tarih yasak | Fiziksel stok/muhasebe tutarlılığını korumak ve geçmişe dönük kayıtları yetki denetimine tabi tutmak | — |
| 2026-11-23 | Stok bakiyesi eşzamanlılık kontrolü için `version` tabanlı Optimistic Locking + Uygulama Katmanında Retry seçildi | ERP iş yükünde düşük çakışma oranı, mevcut `version` altyapısıyla uyum ve DB satır kilidi/deadlock'tan kaçınma | ADR-0010 |
| 2026-12-28 | Q3: v1'de otomatik rezervasyon süre sonu job'ı yok; `expiresAt` saklanır ve `ConsumeReservation` anında süresi dolmuşsa reddedilir | Karmaşık arka plan zamanlayıcısını erteleyip (YAGNI) domain seviyesinde süre sonu tutarlılığını korumak | — |

---

## 12. İLERLEME TABLOSU (AI her adım sonunda günceller)

| Step | Başlık | Durum |
|---|---|---|
| 0 | Modül iskeleti ve sınır kuralları | ✅ |
| 1 | Value object'ler (`Quantity`, `WarehouseCode`, `MovementReference`) | ✅ |
| 2 | `Warehouse` aggregate | ✅ |
| 3 | `StockMovement` + `StockBalance` domain mantığı | ✅ |
| 4 | Domain event'ler ve `Reservation` aggregate | ✅ |
| 5 | Application: port'lar + `CreateWarehouse` (in-memory fake ile) | ✅ |
| 6 | Prisma şeması, migration, RLS, append-only trigger | ✅ |
| 7 | Infrastructure: repository + mapper + Testcontainers testleri | ✅ |
| 8 | Outbox entegrasyonu ve event yayınlama | ✅ |
| 9 | `ReceiveStock` (ilk uçtan uca dikey dilim) | ✅ |
| 10 | `IssueStock` + eşzamanlılık kontrolü | ✅ |
| 11 | `TransferStock` (tek transaction, iki hareket) | ✅ |
| 12 | `AdjustStock` ve `ReverseMovement` | ✅ |
| 13 | Query'ler: bakiye ve hareket geçmişi (read model, cursor pagination) | ✅ |
| 14 | Presentation: controller, DTO, contracts, OpenAPI, izinler | ✅ |
| 15 | Rezervasyon akışı + `InventoryFacade` | 🟨 |
| 16 | Frontend ekranları (Next.js) | ⬜ |
| 17 | Sertleştirme: tenant izolasyonu, mimari testler, gözlemlenebilirlik, dokümantasyon | ⬜ |

Durum simgeleri: ⬜ başlamadı · 🟨 devam ediyor · ✅ tamamlandı · ⛔ bloklandı

---

## 13. ADIM ADIM REHBER

> Her adım: **Hedef → Öğretilen kavram → Dosyalar → Yapılacaklar → Testler → Kabul kriterleri → ⛔ DUR**.
> Bir adımı bitirince AI **durur** ve kullanıcıdan `devam` bekler.

---

### Step 0 — Modül iskeleti ve sınır kuralları

> **Bu Step tek seferde yapılmaz.** Aşağıdaki 0.1–0.9 **ayrı adımlardır**, her biri kendi yanıtında, aralarında `devam` ile. Projede henüz monorepo/Nest/Next kurulu değilse 0.1–0.3 proje genelinde **bir kez** yapılır (sonraki modüllerde tekrar edilmez).

#### Step 0.1 — Monorepo/workspace var mı, kontrolü ve kök kurulumu
- **Amaç:** `pnpm` + workspace dosyası var mı bak; yoksa **yalnızca** `pnpm workspace` tanımını (package.json + pnpm-workspace.yaml) oluştur. Henüz Nest/Next/Prisma **yok**.
- **Tek komut/eylem:** `package.json` + `pnpm-workspace.yaml` oluşturma (ya da mevcutsa "zaten var" tespiti).
- **Kabul kriterleri:** `pnpm install` hatasız çalışıyor · başka hiçbir araç kurulmadı.
- ⛔ **DUR.**

#### Step 0.2 — `apps/api` iskeletinin kurulumu (yalnızca Nest CLI)
- **Amaç:** Boş bir NestJS uygulaması.
- **Tek komut:** Nest proje oluşturma komutu (`nest new apps/api` veya eşdeğeri) — **başka hiçbir paket eklenmez**.
- **Kabul kriterleri:** `apps/api` içinde Nest varsayılan iskeleti çalışıyor (`main.ts` ayağa kalkıyor) · henüz Prisma, modül, config yok.
- ⛔ **DUR.**

#### Step 0.3 — `apps/web` iskeletinin kurulumu (yalnızca Next CLI)
- **Amaç:** Boş bir Next.js uygulaması.
- **Tek komut:** `create-next-app` (App Router, TypeScript) — ekstra kütüphane **eklenmez**.
- **Kabul kriterleri:** `apps/web` boş sayfayla ayağa kalkıyor.
- ⛔ **DUR.**

#### Step 0.4 — Ortak paketler: `tsconfig`, `eslint-config` iskeleti
- **Amaç:** `packages/tsconfig`, `packages/eslint-config` boş/minimal paketleri.
- **Tek eylem:** Bu iki paketin `package.json` + minimum config dosyası. **Kurallar henüz yazılmaz**, sadece paket var olur.
- **Kabul kriterleri:** `apps/api` ve `apps/web` bu paketleri workspace bağımlılığı olarak çözebiliyor.
- ⛔ **DUR.**

#### Step 0.5 — Prisma kurulumu (init, şema yok)
- **Amaç:** `apps/api` içinde Prisma CLI kurulumu ve `prisma init`.
- **Tek komut:** `pnpm add -D prisma` + `pnpm add @prisma/client`, ardından `npx prisma init`.
- **Kabul kriterleri:** `schema.prisma` boş/varsayılan halde var · `.env`'de `DATABASE_URL` placeholder.
- ⛔ **DUR.** (Gerçek model/migration Step 6'da; burada sadece araç kurulumu.)

#### Step 0.6 — `inventory` modülü için boş klasör iskeleti
- **Amaç:** §9'daki klasör yapısını **dosyasız/boş** kurmak (her klasörde `.gitkeep`).
- **Tek eylem:** Klasörleri oluşturma. Henüz `inventory.module.ts`, `index.ts` **yok**.
- **Kabul kriterleri:** `tree modules/inventory` çıktısı §9 ile birebir eşleşiyor.
- ⛔ **DUR.**

#### Step 0.7 — `inventory.module.ts` + `index.ts` + boş `README.md`
- **Amaç:** Modülü somutlaştıran üç minimal dosya (içerik olarak sadece iskelet, iş mantığı yok).
- **Kabul kriterleri:** Nest uygulaması bu modülü import edince hata vermiyor (henüz `AppModule`'e eklenmedi).
- ⛔ **DUR.**

#### Step 0.8 — Modülü `AppModule`'e kaydetme ve derleme doğrulaması
- **Amaç:** `inventory.module.ts`'i `AppModule`'e ekleyip uygulamanın ayağa kalktığını doğrulamak.
- **Kabul kriterleri:** `pnpm --filter api start` hatasız ayağa kalkıyor.
- ⛔ **DUR.**

#### Step 0.9 — Bağımlılık/sınır kuralının araca eklenmesi (dependency-cruiser veya eslint-boundaries)
- **Amaç:** "inventory dışından `inventory/domain`'e import yasak" ve "domain, framework/Prisma import edemez" kuralını **tek bir config dosyasıyla** eklemek.
- **Öğretilen kavram:** Mimari kuralın araçla (CI'da) zorlanması.
- **Testler:** Kasıtlı ihlal eden geçici bir import satırı eklenir → kural kırılır → satır geri alınır.
- **Kabul kriterleri:** Kural dosyası var · ihlal denemesi kanıtlanmış şekilde kırılıyor · geçici ihlal dosyası temizlendi.
- ⛔ **DUR.** (Step 0 bu alt adımla kapanır; ilerleme tablosunda `Step 0` artık tek satırda ✅ olur.)

### Step 1 — Value object'ler
- **Hedef:** `Quantity`, `WarehouseCode`, `MovementReference`.
- **Öğretilen kavramlar:** Value object, immutability, "primitive obsession"tan kaçınma, `Decimal` ile güvenli sayı hesabı.
- **Ön koşul:** Q2 ve Q5 cevaplanmış olmalı.
- **Yapılacaklar:** Fabrika metotları (`Quantity.of(...)` → `Result`), `add`, `subtract`, `isGreaterThan`, `equals`; birim uyuşmazlığı hatası.
- **Testler:** Geçerli/geçersiz oluşturma, toplama/çıkarma, birim uyuşmazlığı, ondalık hassasiyet (örn. `0.1 + 0.2`), eşitlik, normalizasyon.
- **Kabul kriterleri:** Domain saf (framework importu yok) · `float` kullanımı yok · testler yeşil.
- ⛔ **DUR.**

### Step 2 — `Warehouse` aggregate
- **Hedef:** Depo yaşam döngüsü ve invariant'ları.
- **Öğretilen kavramlar:** Aggregate root, davranış odaklı model (setter yok), domain event üretimi.
- **Yapılacaklar:** `create`, `rename`, `deactivate`, `activate`, `changeNegativeStockPolicy`; `WarehouseCreated/Deactivated` event'lerini aggregate içinde topla (`pullDomainEvents()`).
- **Testler:** Her davranış, pasif depo kuralı, kod değişmezliği, event üretimi.
- **Kabul kriterleri:** State dışarıdan doğrudan değiştirilemiyor · tüm davranışlar testli.
- ⛔ **DUR.**

### Step 3 — `StockMovement` ve `StockBalance` domain mantığı
- **Hedef:** Hareketin bakiyeye etkisi ve negatif stok kuralı.
- **Öğretilen kavramlar:** Ledger/append-only modelleme, projeksiyon, domain servisi (`StockPolicy`), invariant koruma.
- **Ön koşul:** Q1 cevaplanmış olmalı.
- **Yapılacaklar:** Hareket tiplerinin yönü, `StockBalance.apply(movement, policy)`, `reserve/releaseReservation`, ters hareket üretimi (`StockMovement.reverse()`), çift ters çevirme engeli.
- **Testler:** Tablo tabanlı testler (tip × başlangıç bakiyesi × politika → sonuç), negatif stok senaryoları, rezerve ≤ eldeki, ters hareketin bakiyeyi eski haline getirmesi, **özellik tabanlı (property-based)**: "herhangi bir hareket dizisi sonrası bakiye = hareketlerin işaretli toplamı".
- **Kabul kriterleri:** İş kuralları §8/1–3,6 domain'de zorlanıyor · property testi yeşil.
- ⛔ **DUR.**

### Step 4 — Domain event'ler ve `Reservation` aggregate
- **Hedef:** Kalan event'ler + rezervasyon durum makinesi.
- **Öğretilen kavramlar:** State machine, geçersiz geçişlerin hata olması, event isimlendirme (geçmiş zaman).
- **Yapılacaklar:** §5'teki event sınıfları (payload'lar serileştirilebilir, sürümlü: `eventVersion`), `Reservation` geçişleri.
- **Testler:** Geçerli/geçersiz her geçiş, event payload'ları.
- **Kabul kriterleri:** Event'ler infrastructure'a bağımlı değil · geçiş matrisi tam testli.
- ⛔ **DUR.**

### Step 5 — Application: port'lar + `CreateWarehouse`
- **Hedef:** İlk command handler, **veritabanı olmadan** çalışır.
- **Öğretilen kavramlar:** Port & adapter, handler yapısı, Unit of Work portu, in-memory fake ile test, `Result` ile hata akışı.
- **Yapılacaklar:** `WarehouseRepository`, `UnitOfWork`, `Clock`, `CurrentTenant` port'ları; `CreateWarehouseCommand` + handler (benzersiz kod kontrolü, yetki kontrolü, event'leri toplama); `InMemoryWarehouseRepository` (yalnız test için).
- **Testler:** Başarılı oluşturma, tekrar eden kod, yetkisiz kullanıcı.
- **Kabul kriterleri:** Handler yalnız port'lara bağımlı · Prisma/Nest importu yok · testler DB'siz çalışıyor.
- ⛔ **DUR.**

### Step 6 — Prisma şeması, migration, RLS, append-only trigger
- **Hedef:** §6'daki veri modelinin fiziksel karşılığı.
- **Öğretilen kavramlar:** Prisma `multiSchema`, güvenli migration, RLS, DB seviyesinde değişmezlik (trigger), index tasarımı.
- **Yapılacaklar:** Prisma modelleri, migration, `stock_movements` için UPDATE/DELETE engelleyen trigger, tüm tablolarda RLS politikaları, §6'daki index'ler.
- **Testler:** Migration temiz DB'de uygulanıyor · trigger UPDATE/DELETE'i reddediyor · RLS başka tenant verisini göstermiyor (ham SQL testi).
- **Kabul kriterleri:** Prisma tipleri hâlâ yalnız infrastructure'da · migration geri alınabilir/güvenli.
- ⛔ **DUR.**

### Step 7 — Infrastructure: repository + mapper + entegrasyon testleri
- **Hedef:** Port'ların Prisma implementasyonu.
- **Öğretilen kavramlar:** Mapper (domain ↔ persistence), Testcontainers, DB'yi mock'lamama, optimistic locking (`version`).
- **Yapılacaklar:** `PrismaWarehouseRepository`, `PrismaStockRepository`, mapper'lar, Prisma tabanlı `UnitOfWork`, tenant extension.
- **Testler (Testcontainers):** Kaydet/yükle round-trip, benzersiz kod ihlali, `version` çakışması hatası, tenant izolasyonu.
- **Kabul kriterleri:** Repository domain nesnesi dönüyor (Prisma modeli değil) · entegrasyon testleri gerçek PostgreSQL'de yeşil.
- ⛔ **DUR.**

### Step 8 — Outbox entegrasyonu
- **Hedef:** Event'ler iş verisiyle aynı transaction'da kaydedilip yayınlanır.
- **Öğretilen kavramlar:** Outbox pattern, at-least-once teslimat, idempotent tüketici, "çift yazma" probleminin çözümü.
- **Yapılacaklar:** `UnitOfWork` commit'inde aggregate event'lerini outbox'a yaz; `CreateWarehouse` bunu kullanır; test amaçlı basit bir dinleyici.
- **Testler:** İş verisi + outbox atomik (biri başarısızsa ikisi de yok) · aynı event iki kez işlenince yan etki tek.
- **Kabul kriterleri:** Event kaybı senaryosu testle kanıtlanmış şekilde engellenmiş.
- ⛔ **DUR.**

### Step 9 — `ReceiveStock` (ilk uçtan uca dikey dilim)
- **Hedef:** Komuttan veritabanına, event'e kadar tam akış.
- **Öğretilen kavramlar:** Vertical slice, bakiyeyi hareketle aynı transaction'da güncelleme, idempotency anahtarı.
- **Ön koşul:** Q4 cevaplanmış olmalı.
- **Yapılacaklar:** Command + handler (depo aktif mi, ürün var mı → `ProductLookupPort` stub, hareket + bakiye güncelleme, `StockReceived` outbox'a), idempotency kontrolü.
- **Testler:** Birim (fake), entegrasyon (gerçek DB), aynı idempotency anahtarıyla tekrar → tek hareket, pasif depo reddi.
- **Kabul kriterleri:** Bakiye = hareket toplamı doğrulama testi yeşil.
- ⛔ **DUR.**

### Step 10 — `IssueStock` + eşzamanlılık kontrolü
- **Hedef:** Aynı anda gelen çıkışlar stoku eksiye düşürmez.
- **Öğretilen kavramlar:** Race condition, optimistic locking vs `SELECT … FOR UPDATE`, transaction isolation, yeniden deneme politikası. **Bu adımda iki yaklaşım kıyaslanır; seçim ADR'ye yazılır.**
- **Yapılacaklar:** Handler + seçilen kilit stratejisi + çakışmada davranış (retry/hata).
- **Testler:** **Eşzamanlılık testi:** 50 paralel çıkış, stok 30 → tam 30 başarılı, bakiye 0, negatife düşmez. Negatif stok izinli depoda farklı sonuç.
- **Kabul kriterleri:** Eşzamanlılık testi **tekrarlı çalıştırmada** kararlı · ADR yazıldı.
- ⛔ **DUR.**

### Step 11 — `TransferStock`
- **Hedef:** İki depo arasında atomik transfer.
- **Öğretilen kavramlar:** Çoklu hareket tek transaction, **kilit sırası** (deadlock önleme: ID sırasıyla kilitle).
- **Testler:** Başarılı transfer, kaynakta yetersiz stok → hiçbir hareket yok, karşılıklı eşzamanlı transferler (A→B ve B→A) deadlock üretmiyor.
- **Kabul kriterleri:** İki hareket aynı `reference` ile bağlı · `StockTransferred` event'i tek.
- ⛔ **DUR.**

### Step 12 — `AdjustStock` ve `ReverseMovement`
- **Hedef:** Sayım düzeltmesi ve ters kayıt.
- **Öğretilen kavramlar:** Silme yerine ters kayıt, denetlenebilirlik, neden/gerekçe zorunluluğu.
- **Testler:** Düzeltme yönleri, ters hareketin etkisi, aynı hareketi ikinci kez ters çevirme reddi, izin kontrolü (`inventory.stock.adjust`).
- **Kabul kriterleri:** Hiçbir akışta UPDATE/DELETE yok · audit alanları (`createdBy`, `note`) dolu.
- ⛔ **DUR.**

### Step 13 — Query'ler (okuma tarafı)
- **Hedef:** Bakiye ve hareket geçmişi sorguları.
- **Öğretilen kavramlar:** CQRS-lite, read model, parametreli raw SQL, **cursor-based pagination**, index kullanımı (`EXPLAIN`).
- **Yapılacaklar:** `ListStockBalances`, `GetStockBalance`, `ListStockMovements`, `GetMovementHistoryForProduct`; tüm sorgular DTO döner, domain'e uğramaz.
- **Testler:** Filtreler, sayfalama sınırları, tenant izolasyonu, büyük veri setinde (ör. 100k hareket) makul süre.
- **Kabul kriterleri:** `EXPLAIN` çıktısında beklenen index kullanılıyor · SQL'de string birleştirme yok.
- ⛔ **DUR.**

### Step 14 — Presentation katmanı
- **Hedef:** HTTP API.
- **Öğretilen kavramlar:** İnce controller, paylaşılan Zod şemaları (`packages/contracts`), problem+json hata formatı, izin guard'ı, OpenAPI.
- **Yapılacaklar:** Controller'lar, request/response DTO, domain hata → HTTP durum eşlemesi, para/miktar JSON'da string, `Idempotency-Key` header'ı.
- **Testler:** Supertest: yetki (401/403), doğrulama (400/422), başarılı akış, hata formatı, tenant izolasyonu.
- **Kabul kriterleri:** Controller'da iş mantığı yok · OpenAPI üretiliyor · entity dışarı sızmıyor.
- ⛔ **DUR.**

### Step 15 — Rezervasyon akışı ve `InventoryFacade`
- **Hedef:** Diğer modüllerin kullanacağı public API.
- **Öğretilen kavramlar:** Facade ile modül sınırı, kullanılabilir stok hesabı, rezerve → tüketim akışı.
- **Ön koşul:** Q3 cevaplanmış olmalı.
- **Yapılacaklar:** `ReserveStock`, `ReleaseReservation`, `ConsumeReservation` (çıkışla birlikte), `InventoryFacade`, `index.ts` export'ları.
- **Testler:** Kullanılabilir miktarı aşan rezervasyon reddi, eşzamanlı rezervasyon testi, tüketimle çıkışın tutarlılığı.
- **Kabul kriterleri:** Dışarıya yalnızca facade + event + DTO açık · mimari testi yeşil.
- ⛔ **DUR.**

### Step 16 — Frontend ekranları
- **Hedef:** Depo listesi/formu, stok bakiyeleri, hareket geçmişi, giriş/çıkış/transfer formları.
- **Öğretilen kavramlar:** Server Component vs Client Component ayrımı, TanStack Query/Table, paylaşılan Zod şemasıyla form doğrulama, hata/yükleniyor/boş durumlar.
- **Testler:** Bileşen testleri + bir Playwright akışı (depo oluştur → stok gir → bakiyeyi gör).
- **Kabul kriterleri:** İş kuralı frontend'de tekrarlanmıyor · a11y ve i18n (tr/en) temel seviyede.
- ⛔ **DUR.**

### Step 17 — Sertleştirme ve kapanış
- **Hedef:** Modülü "bitti" sayılabilir hale getirmek.
- **Yapılacaklar:** Modül Tanımı Bitti Kriterleri (§14) taraması, eksik testlerin tamamlanması, loglama/metrik/trace eklemeleri, README + ADR'lerin güncellenmesi, `docs/domain-glossary.md` güncellemesi, **retrospektif**: neler öğrendik, sonraki modülde neyi farklı yapardık.
- **Kabul kriterleri:** §14'ün tüm maddeleri ✅.
- ⛔ **DUR.** (Modül tamam; sıradaki modüle geçiş kullanıcının kararı.)

---

## 14. Modül Tanımı Bitti Kriterleri (Definition of Done)

- [ ] Public API (`index.ts`) tanımlı; dışarıdan iç dosyalara erişim mimari testle yasak
- [ ] Tüm command/query'ler testli (birim + entegrasyon); eşzamanlılık testleri kararlı
- [ ] **Tenant izolasyonu testi** var (A tenant'ı B'nin verisini göremez)
- [ ] `stock_movements` DB seviyesinde değiştirilemez; bakiye = hareket toplamı doğrulaması yeşil
- [ ] Outbox: atomiklik ve idempotency testleri yeşil
- [ ] Domain katmanında framework/Prisma/`float` yok
- [ ] İzinler tanımlı ve her endpoint'te zorunlu
- [ ] OpenAPI güncel; hata formatı standart
- [ ] Gözlemlenebilirlik: yapılandırılmış log, `traceId`, temel metrikler
- [ ] README (amaç, sınır, event'ler, mimari derinlik) ve ADR'ler güncel
- [ ] Glossary güncel; ilerleme tablosu tamamen ✅

---

## 15. Başlangıç Komutu (kullanıcı AI'a bunu yazar)

```
docs/modules/inventory/MODULE.md dosyasını ve AGENTS.md'yi oku.
Protokole uy: yalnızca Step 0'ı uygula, zorunlu yanıt formatını kullan,
bitirince dur ve benden "devam" bekle.
```
