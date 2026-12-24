# AGENTS.md — ERP Projesi AI Çalışma Kuralları

> Bu dosya, bu repoda çalışan **her AI asistanı** (Claude Code, Cursor, Copilot, vb.) için bağlayıcıdır.
> Claude Code kullanıyorsan bu dosyayı `CLAUDE.md` adıyla da kopyala/symlink'le.
> Kod yazmadan, değiştirmeden veya öneri sunmadan önce **bu dosyayı oku**. Çelişki durumunda öncelik sırası:
> 1. Kullanıcının o anki açık talimatı → 2. Bu dosya → 3. `docs/adr/` kararları → 4. Genel iyi pratikler.
> Bu dosyadaki bir kuralı ihlal etmen gerekiyorsa **dur, nedenini açıkla, onay iste**.

---

## 1. Proje Özeti

- **Ürün:** Modüler, çok kiracılı (multi-tenant) ERP sistemi. Hedef pazar: Türkiye (e-Fatura/e-Arşiv, Tek Düzen Hesap Planı, KDV/stopaj, çoklu para birimi).
- **Amaç:** Hem üretim kalitesinde bir ürün hem de öğretici bir referans proje. Bu yüzden **"neden böyle yaptık"** her zaman en az "nasıl yaptık" kadar önemlidir.
- **Mimari:** Modüler monolit + pragmatik Clean Architecture + DDD-lite + CQRS-lite.

### Teknoloji Yığını

| Katman | Teknoloji |
|---|---|
| Backend | NestJS (TypeScript, strict) |
| Frontend | Next.js (App Router), React, TanStack Query/Table, React Hook Form + Zod, shadcn/ui |
| Veritabanı | PostgreSQL |
| ORM | Prisma (+ gerektiğinde `$queryRaw` / Kysely, sadece okuma tarafında) |
| Kuyruk/Cache | Redis + BullMQ |
| Monorepo | pnpm workspaces + Turborepo |
| Test | Vitest/Jest, Supertest, Testcontainers, Playwright |
| Doğrulama | Zod (paylaşılan şemalar) |

---

## 2. Temel Mimari İlkeler (Pazarlık Edilemez)

1. **Bağımlılık kuralı:** Bağımlılıklar yalnızca içeri doğru akar: `presentation → application → domain`. `infrastructure`, `application`'daki arayüzleri (port) implemente eder. **Domain hiçbir şeye bağımlı değildir** (NestJS, Prisma, Zod-http, Express dahil).
2. **Modül sınırları kutsaldır.** Bir modül diğerinin yalnızca **public API**'sini (`index.ts` ile dışa açılan facade/event/DTO) kullanabilir. Başka modülün repository'sine, entity'sine, Prisma modeline erişmek yasaktır.
3. **Modül başına mimari derinlik seçilir.**
   - **Çekirdek modüller** (accounting, inventory, sales, purchasing, pricing): tam katmanlı (domain/application/infrastructure/presentation).
   - **Destek/CRUD modülleri** (units, countries, settings): sade katmanlı (controller + service + repository), domain katmanı zorunlu değil.
   - Seçim her modülün `README.md` dosyasında belirtilir.
4. **Prisma bir altyapı detayıdır.** Prisma tipleri domain ve application katmanına sızmaz. Repository arayüzü domain/application'da, implementasyonu `infrastructure/`'da yaşar. Mapper ile dönüştürülür.
5. **Yazma ve okuma ayrıdır (CQRS-lite).**
   - **Command:** domain modelinden geçer, aggregate invariant'larını korur.
   - **Query:** domain'e uğramaz; doğrudan optimize edilmiş okuma modeli (Prisma select, raw SQL, view) kullanır, DTO döner.
6. **Modüller arası iletişim:** (a) senkron gerekiyorsa public facade/port, (b) aksi halde **domain event**. Event'ler **Outbox pattern** ile aynı transaction'da kaydedilir.
7. **Önce basit çöz.** Gereksiz soyutlama, erken genelleme, "ileride lazım olur" kodu yazma (YAGNI). Ama sınır ihlali ve veri bütünlüğünde asla taviz verme.
8. **Mikroservis yok.** Monolit içinde modül sınırlarını temiz tut; ayrıştırma ihtiyacı doğarsa ADR ile karar verilir.

---

## 3. Repo Yapısı

```
.
├── apps/
│   ├── api/                      # NestJS uygulaması (composition root)
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── app.module.ts
│   │   │   ├── modules/          # İş modülleri (aşağıya bak)
│   │   │   └── shared/           # Modüller arası teknik ortak kod (kernel)
│   │   └── prisma/
│   │       ├── schema.prisma
│   │       └── migrations/
│   └── web/                      # Next.js uygulaması
├── packages/
│   ├── contracts/                # Paylaşılan Zod şemaları, DTO tipleri, enum'lar
│   ├── eslint-config/
│   └── tsconfig/
├── docs/
│   ├── adr/                      # Architecture Decision Records
│   ├── architecture.md
│   └── domain-glossary.md        # Ortak dil (Ubiquitous Language)
├── AGENTS.md
└── CLAUDE.md                     # AGENTS.md ile aynı (symlink)
```

### Modül İç Yapısı (çekirdek modül)

```
modules/inventory/
├── index.ts                      # YALNIZCA public API (facade, event tipleri, DTO'lar)
├── inventory.module.ts
├── README.md                     # Modülün amacı, sınırı, mimari derinliği, event'leri
├── domain/
│   ├── entities/                 # Aggregate root'lar ve entity'ler
│   ├── value-objects/            # Money, Quantity, Sku ...
│   ├── events/                   # Domain event'ler
│   ├── services/                 # Domain servisleri (saf iş kuralı)
│   └── errors/                   # Domain hataları
├── application/
│   ├── commands/                 # Command + handler (yazma)
│   ├── queries/                  # Query + handler (okuma)
│   ├── ports/                    # Repository / dış servis arayüzleri
│   ├── event-handlers/           # Diğer modül event'lerine tepki
│   └── dto/
├── infrastructure/
│   ├── persistence/              # Prisma repository implementasyonları, mapper'lar
│   ├── read-models/              # Raw SQL / view tabanlı okuma
│   └── adapters/                 # Dış sistem adaptörleri
└── presentation/
    ├── http/                     # Controller, request/response DTO, guard'lar
    └── jobs/                     # BullMQ processor'ları
```

---

## 4. Katman Kuralları

### Domain
- Saf TypeScript. Framework, ORM, I/O, `Date.now()`/`new Date()` doğrudan çağrısı yok (saat `Clock` portu ile enjekte edilir).
- **Aggregate root** kendi invariant'larını korur; dışarıdan state doğrudan değiştirilmez, davranış metodu çağrılır (`order.confirm()`, `stock.reserve(qty)`).
- Bir transaction = bir aggregate. Aggregate'ler birbirine **ID ile** referans verir, nesne ile değil.
- **Value object**'ler immutable ve eşitlik değer üzerinden. Para, miktar, yüzde, vergi oranı, IBAN, vergi no için ilkel tip (`number`, `string`) kullanma.
- Domain event'ler geçmiş zamanda adlandırılır: `InvoiceIssued`, `StockReserved`.
- Hatalar domain hatası olarak fırlatılır (`InsufficientStockError`); HTTP'ye çevirme presentation katmanının işidir.

### Application
- Her kullanım senaryosu **tek bir command/query handler**'dır (tek sorumluluk).
- Handler akışı: yetki kontrolü → aggregate'i yükle → davranışı çağır → kaydet → event'leri outbox'a yaz. İş kuralı handler'a sızmaz, domain'de kalır.
- Transaction sınırı application katmanındadır (Unit of Work portu).
- Handler içinde başka modülün internal'ına erişim yok; yalnız o modülün public API'si.

### Infrastructure
- Repository'ler domain nesnesi döner, Prisma modeli değil. Mapper zorunlu.
- Dış servis (e-Fatura entegratörü, SMS, e-posta) her zaman **port + adapter** ile; adapter değiştirilebilir olmalı.

### Presentation
- Controller ince olmalı: doğrula (Zod) → command/query gönder → sonucu map'le. İş mantığı yok.
- Request/response DTO'ları domain entity'sini asla doğrudan dışarı vermez.

---

## 5. Domain Modelleme Kuralları (ERP'ye Özel)

- **Para:** Her zaman `Money` value object (`amount: Decimal`, `currency`). `number`/`float` ile para hesabı **yasak**. DB'de `NUMERIC(19,4)` (kur için `NUMERIC(19,8)`). Yuvarlama kuralı tek yerde, açıkça tanımlı.
- **Miktar:** `Quantity` value object (değer + ölçü birimi); birim dönüşümü domain servisinde.
- **Muhasebe = ledger:** Yevmiye kayıtları **değiştirilmez/silinmez**. Düzeltme = ters kayıt (reversal). Borç toplamı = alacak toplamı invariant'ı aggregate içinde zorlanır.
- **Stok = hareket bazlı:** Bakiye, stok hareketlerinin toplamıdır; bakiye alanı varsa türetilmiş/önbellek olarak ele alınır. Negatif stok politikası açıkça yapılandırılır.
- **Durum makineleri:** Belge yaşam döngüleri (taslak → onaylı → faturalandı → iptal) açık state machine ile modellenir; geçersiz geçiş domain hatası fırlatır.
- **Belge numaralandırma:** Gap-free gereken numaralar (fatura) DB sequence değil, tenant/seri bazlı kilitli sayaçla üretilir; transaction içinde.
- **Zaman:** UTC saklanır; gösterim tenant saat diliminde. Mali dönem/tarih alanları `date` tipinde, saat bilgisi ile karıştırılmaz.
- **Silme:** İş kaydı fiziksel silinmez. Soft delete (`deleted_at`) veya durum alanı kullanılır; mali belgelerde silme yoktur, iptal/ters kayıt vardır.
- **Ortak dil:** Terimler `docs/domain-glossary.md`'de tanımlıdır. Kodda Türkçe/İngilizce karışımı yapma: **kod İngilizce**, glossary'de Türkçe karşılık yazılır (örn. `Invoice` = Fatura, `CurrentAccount` = Cari Hesap).

---

## 6. Veri ve Prisma Kuralları

- Her iş tablosunda: `id` (UUID v7 tercih), `tenant_id`, `created_at`, `updated_at`, `created_by`, `updated_by`, `version` (optimistic lock).
- **Multi-tenancy:** Tek şema + `tenant_id`. Tenant filtresi **uygulama katmanında unutulabilir bir şey olmamalı**: Prisma extension ile otomatik enjekte edilir **ve** PostgreSQL RLS ile ikinci savunma hattı kurulur.
- Para alanları `Decimal`; Prisma'da `Decimal` ↔ domain `Money` dönüşümü mapper'da.
- **Migration kuralları:**
  - Her şema değişikliği migration ile; elle DB değişikliği yok.
  - Uygulanmış migration **düzenlenmez**; yeni migration eklenir.
  - Yıkıcı değişiklikler (kolon silme, tip değiştirme) **expand → migrate → contract** adımlarıyla yapılır.
  - Büyük tabloya index eklerken `CREATE INDEX CONCURRENTLY` düşün.
- **Index:** Her yabancı anahtar, her sık filtre/sıralama alanı ve `tenant_id` içeren bileşik index'ler bilinçli tasarlanır. Yeni sorgu = index gözden geçirme.
- **N+1** yasak: `include`/`select` ile veya toplu sorgu ile çöz.
- **Pagination:** Büyük listelerde **cursor-based**. `offset` yalnızca küçük, sabit veri setlerinde.
- `$queryRaw` yalnızca `infrastructure/read-models` içinde; **parametreli** (string birleştirme ile SQL kurmak yasak).
- Seed verisi ve test verisi factory/builder ile üretilir; üretim veritabanına seed ile iş verisi basılmaz.

---

## 7. Tutarlılık, Eşzamanlılık, Dayanıklılık

- **Unit of Work:** Bir command = bir DB transaction. Transaction içinde dış HTTP çağrısı **yapma**.
- **Outbox pattern:** Domain event'ler iş verisiyle **aynı transaction'da** `outbox` tablosuna yazılır; ayrı bir worker yayınlar. Event handler'lar **idempotent** olmalıdır.
- **Idempotency:** Dışarıdan tetiklenen yazma endpoint'leri (ödeme, fatura gönderimi, webhook) `Idempotency-Key` destekler.
- **Eşzamanlılık:** Stok düşümü, bakiye, sayaç gibi çekişmeli işlemlerde optimistic lock (`version`) veya `SELECT ... FOR UPDATE`. Çakışmada yeniden deneme politikası açık olmalı.
- **Uzun süren işler** (toplu fatura, mutabakat, rapor, e-fatura gönderimi) HTTP isteğinde değil BullMQ'da çalışır; retry, backoff, dead-letter tanımlı.
- **Dış sistemler:** timeout, retry, circuit breaker; hatalar yutulmaz, loglanır ve izlenebilir bırakılır.
- **Saga/süreç yöneticisi:** Birden fazla modüle yayılan uzun iş akışlarında (sipariş → rezervasyon → fatura → ödeme) telafi (compensation) adımları tasarlanır.

---

## 8. API Kuralları

- REST + OpenAPI (Swagger) otomatik üretilir. Versiyonlama: `/api/v1/...`.
- Kaynak isimleri çoğul ve İngilizce: `/invoices`, `/stock-movements`.
- Doğrulama **sunucuda her zaman** yapılır (Zod, `packages/contracts`'taki şemalar frontend ile paylaşılır).
- Standart hata formatı (RFC 7807 `application/problem+json`): `type`, `title`, `status`, `detail`, `code`, `traceId`.
- Liste endpoint'leri: cursor pagination, filtre ve sıralama whitelist'li (rastgele alana sıralama yok).
- Para değerleri JSON'da **string** (ondalık hassasiyet kaybı olmaması için), para birimi yanında.
- Dışarıya iç ID/şema detayı sızdırma; response DTO'ları ayrıdır.

---

## 9. Güvenlik ve Yetkilendirme

- Kimlik doğrulama: kısa ömürlü access token + refresh token rotasyonu; parola Argon2id.
- **Yetkilendirme 3 katmanlıdır:** rol → izin (permission) → kayıt seviyesi kapsam (şube, depo, departman). CASL benzeri policy yapısı kullan; yetki kontrolü **application katmanında** yapılır, yalnızca controller guard'ına güvenme.
- Her endpoint varsayılan olarak **korumalıdır**; herkese açık olanlar açıkça işaretlenir.
- **Audit log:** Kim, ne zaman, hangi kaydı, eski/yeni değerle değiştirdi. Mali ve yetkiyle ilgili işlemler için zorunlu, değiştirilemez (append-only).
- Gizli bilgiler (anahtarlar, parola, token, TCKN, IBAN) **asla** loglanmaz, koda gömülmez; ortam değişkeni/secret manager kullanılır. KVKK kapsamındaki kişisel veriler için maskeleme ve erişim logu.
- Girdi doğrulama, çıktı kodlama, rate limiting, CORS whitelist, güvenlik header'ları (helmet) varsayılan açık.
- Bağımlılık güvenliği: `pnpm audit` / Dependabot CI'da.

---

## 10. Frontend (Next.js) Kuralları

- **Server Components varsayılan**, `"use client"` yalnızca etkileşim gereken yaprak bileşenlerde.
- Sunucu verisi **TanStack Query** (client) veya server fetch (RSC) ile; global state yalnız gerçek UI state için.
- Formlar: React Hook Form + `packages/contracts`'tan Zod şeması (backend ile aynı şema).
- Frontend iş kuralı **tekrarlamaz**: toplam, vergi, stok uygunluğu gibi hesaplar backend'den gelir; frontend yalnızca anlık UX önizlemesi yapabilir.
- Büyük tablolar: sunucu taraflı sayfalama/filtreleme/sıralama, sanal liste.
- Erişilebilirlik (a11y), klavye navigasyonu ve çok dilli yapı (i18n: tr/en) baştan düşünülür; metinler koda gömülmez.
- Para/tarih/sayı gösterimi tek yardımcı katmandan (`Intl`), tenant yerel ayarıyla.
- Hata, yükleniyor ve boş durumları her ekranda tasarlanır.

---

## 11. Test Stratejisi

| Seviye | Ne test edilir | Araç | Not |
|---|---|---|---|
| Birim | Domain (aggregate, value object, servis) | Vitest/Jest | I/O yok, hızlı, mock'suz |
| Uygulama | Command/Query handler | Vitest/Jest | Port'lar fake/in-memory |
| Entegrasyon | Repository, migration, outbox, RLS | **Testcontainers (gerçek PostgreSQL)** | DB'yi **mock'lama** |
| API/E2E | Kritik HTTP akışları | Supertest | Auth + tenant izolasyonu dahil |
| UI E2E | Kritik kullanıcı yolculukları | Playwright | Az ama değerli |
| Mimari | Bağımlılık kuralları | dependency-cruiser / eslint-boundaries | CI'da kırıcı |

- Yeni davranış = yeni test. Bug fix = önce bunu yeniden üreten test.
- Testler isimle davranışı anlatır: `should reject confirmation when order has no lines`.
- Para, vergi, yuvarlama, stok, muhasebe dengesi için **property-based** veya geniş tablo testleri.
- **Tenant izolasyonu** için her yeni modülde "A tenant'ı B'nin verisini göremez" testi zorunlu.

---

## 12. Kod Stili ve İsimlendirme

- TypeScript `strict: true`; `any` yasak (zorunluysa `unknown` + daraltma, gerekçe yorumu ile).
- Dosya adları `kebab-case`: `create-invoice.handler.ts`. Sınıflar `PascalCase`, fonksiyon/değişken `camelCase`, sabitler `UPPER_SNAKE_CASE`, DB tabloları/kolonları `snake_case`.
- Anlamlı soneklar: `.entity.ts`, `.vo.ts`, `.command.ts`, `.query.ts`, `.handler.ts`, `.repository.ts`, `.controller.ts`, `.event.ts`, `.mapper.ts`.
- Boolean'lar `is/has/can` ile başlar. Fonksiyon adı fiil, tür adı isimdir.
- Fonksiyonlar küçük ve tek amaçlı; derin iç içe yapı yerine erken dönüş (guard clause).
- Yorum **neden** içindir, **ne** için değil. Kod kendini anlatmalı; anlatamıyorsa yeniden adlandır.
- Magic number/string yok; sabit ya da enum.
- Kullanılmayan kod, kapatılmış yorum bloğu, `console.log` commit'lenmez; loglama için yapılandırılmış logger.
- Format ve lint (Prettier + ESLint) CI'da zorunlu; elle tartışılmaz.

---

## 13. Gözlemlenebilirlik

- Yapılandırılmış JSON log (pino); her istekte `traceId`, `tenantId`, `userId` bağlamı.
- Metrikler (istek süresi, kuyruk derinliği, hata oranı) ve dağıtık izleme (OpenTelemetry).
- Sağlık uçları: `/health/live`, `/health/ready`.
- Hata mesajları kullanıcıya güvenli, loglarda ise teşhis edilebilir olmalı.

---

## 14. Git ve Süreç

- **Trunk-based**: kısa ömürlü feature branch'ler, küçük PR'lar.
- Commit: **Conventional Commits** (`feat(inventory): add stock reservation`). Kapsam = modül adı.
- Bir PR = bir amaç. Mimari değişiklik içeriyorsa ilgili **ADR** PR'a eklenir.
- Her PR: lint + typecheck + test + mimari kural kontrolü yeşil olmadan merge edilmez.
- Sırlar commit'lenmez; `.env.example` güncel tutulur.

### ADR (Architecture Decision Record)
Önemli bir teknik karar (kütüphane seçimi, pattern, sınır değişikliği) alındığında `docs/adr/NNNN-baslik.md` oluşturulur:

```
# NNNN — Başlık
Durum: Önerildi | Kabul edildi | Reddedildi | Yerini aldı (NNNN)
Bağlam: Hangi problem, hangi kısıtlar?
Karar: Ne seçildi?
Alternatifler: Ne düşünüldü, neden elendi?
Sonuçlar: Artıları, eksileri, ileride maliyeti.
```

---

## 15. AI Çalışma Protokolü

### Göreve başlamadan önce
1. İlgili modülün `README.md`'sini ve `docs/domain-glossary.md`'yi oku.
2. Mevcut benzer bir implementasyon var mı bak; **yeni pattern icat etmeden önce mevcut olanı izle**.
3. Görev belirsizse veya iş kuralı eksikse **varsayım yapma, sor.** Özellikle: vergi, muhasebe, yuvarlama, yetki, belge durum geçişleri.
4. Değişiklik bir modül sınırını, şemayı veya güvenliği etkiliyorsa önce kısa bir plan sun.

### Kod yazarken
- Önce domain'i, sonra application'ı, sonra infrastructure/presentation'ı yaz (içten dışa).
- Değişikliği **minimum kapsamda** tut; istenmeyen refactor, rename, format değişikliği yapma.
- Yeni davranışla birlikte testini yaz.
- Yeni bağımlılık eklemeden önce gerekçeni belirt (bakım durumu, boyut, lisans, alternatifler).

### Bitirmeden önce kontrol listesi
- [ ] Bağımlılık kuralı ve modül sınırları korundu mu?
- [ ] Domain katmanına framework/Prisma sızmadı mı?
- [ ] Para/miktar için value object kullanıldı mı, `float` var mı?
- [ ] Tenant izolasyonu ve yetki kontrolü var mı?
- [ ] Transaction sınırı doğru mu, transaction içinde dış çağrı yok mu?
- [ ] Event'ler outbox'a yazılıyor ve handler'lar idempotent mi?
- [ ] Migration güvenli mi, index'ler düşünüldü mü, N+1 yok mu?
- [ ] Girdi doğrulandı mı, hassas veri loglanmıyor mu?
- [ ] Testler yazıldı ve geçiyor mu? Lint/typecheck temiz mi?
- [ ] Gerekliyse ADR/README/glossary güncellendi mi?

### Kesinlikle YAPMA
- ❌ Modül sınırını delmek (başka modülün internal dosyasını import etmek)
- ❌ Domain/application'a Prisma tipi, NestJS decorator'ı, HTTP kavramı sokmak
- ❌ Para için `number`/`float`; ham SQL'de string birleştirme
- ❌ Uygulanmış migration'ı düzenlemek; mali kaydı silmek/güncellemek (ters kayıt kullan)
- ❌ Tenant filtresini atlamak; yetki kontrolünü yalnız frontend'e bırakmak
- ❌ Hata yutmak (`catch {}`), sır loglamak, `any` ile tip sorununu gizlemek
- ❌ Testi geçirmek için testi silmek/gevşetmek; DB'yi entegrasyon testinde mock'lamak
- ❌ İstenmeyen büyük refactor veya "fırsattan istifade" değişiklik

### Yanıt tarzı
- İletişim dili **Türkçe**; kod, tanımlayıcılar, commit mesajları **İngilizce**.
- Önemli bir tasarım seçimi yaptığında **gerekçesini 1–3 cümleyle açıkla** (proje öğretici bir amaç taşıyor): hangi pattern, neden, alternatifi ne.
- Emin olmadığın şeyi emin gibi sunma; belirsizliği ve riski açıkça söyle.

---

## 16. Definition of Done

Bir iş **bitmiş** sayılır, ancak:
1. Kabul kriterleri karşılandı ve çalıştığı doğrulandı,
2. Testler (birim + gerekli entegrasyon) yazıldı ve geçiyor,
3. Lint, typecheck ve mimari kural kontrolleri yeşil,
4. Güvenlik/tenant/yetki kontrolleri yerinde,
5. Migration'lar geri alınabilir/güvenli,
6. Dokümantasyon (README/ADR/OpenAPI/glossary) güncel,
7. Gözlemlenebilirlik (log/metrik) eklendi.

---

## 17. Karar Günlüğü (Başlangıç ADR'leri)

Aşağıdakiler proje başında ADR olarak yazılmalıdır:

- ADR-0001: Modüler monolit seçimi
- ADR-0002: Pragmatik Clean Architecture + modül başına derinlik
- ADR-0003: CQRS-lite (yazma domain'den, okuma doğrudan SQL'den)
- ADR-0004: Outbox pattern ile modüller arası event iletişimi
- ADR-0005: Multi-tenancy: tek şema + `tenant_id` + RLS
- ADR-0006: Para ve miktar için value object, `NUMERIC` saklama
- ADR-0007: Ledger tabanlı muhasebe ve ters kayıt politikası
- ADR-0008: Prisma'nın infrastructure'a hapsedilmesi
- ADR-0009: Test stratejisi (Testcontainers, mimari testler)

> Bu dosya yaşayan bir belgedir. Kurallar değiştiğinde önce ADR yaz, sonra bu dosyayı güncelle.
