export type Locale = 'tr' | 'en';

export interface InventoryMessages {
  readonly appTitle: string;
  readonly moduleTitle: string;
  readonly moduleSubtitle: string;
  readonly localeLabel: string;
  readonly tokenLabel: string;
  readonly tokenPlaceholder: string;
  readonly applyToken: string;
  readonly tabsAriaLabel: string;
  readonly tabs: {
    readonly warehouses: string;
    readonly balances: string;
    readonly operations: string;
    readonly movements: string;
  };
  readonly common: {
    readonly loading: string;
    readonly retry: string;
    readonly refresh: string;
    readonly nextPage: string;
    readonly firstPage: string;
    readonly traceId: string;
    readonly yes: string;
    readonly no: string;
    readonly all: string;
    readonly optional: string;
    readonly idempotentReplayNotice: string;
  };
  readonly warehouses: {
    readonly listTitle: string;
    readonly empty: string;
    readonly createTitle: string;
    readonly codeLabel: string;
    readonly codePlaceholder: string;
    readonly nameLabel: string;
    readonly namePlaceholder: string;
    readonly allowNegativeLabel: string;
    readonly submitCreate: string;
    readonly creating: string;
    readonly createdSuccess: string;
    readonly statusActive: string;
    readonly statusInactive: string;
    readonly negativeAllowedBadge: string;
    readonly negativeBlockedBadge: string;
    readonly onlyActiveFilter: string;
    readonly columns: {
      readonly code: string;
      readonly name: string;
      readonly status: string;
      readonly negativePolicy: string;
    };
  };
  readonly balances: {
    readonly title: string;
    readonly empty: string;
    readonly warehouseFilter: string;
    readonly productFilter: string;
    readonly productPlaceholder: string;
    readonly onlyPositiveFilter: string;
    readonly columns: {
      readonly warehouse: string;
      readonly product: string;
      readonly onHand: string;
      readonly reserved: string;
      readonly available: string;
      readonly updatedAt: string;
    };
  };
  readonly operations: {
    readonly modeAriaLabel: string;
    readonly receiveTab: string;
    readonly issueTab: string;
    readonly transferTab: string;
    readonly warehouseLabel: string;
    readonly fromWarehouseLabel: string;
    readonly toWarehouseLabel: string;
    readonly selectWarehousePlaceholder: string;
    readonly productIdLabel: string;
    readonly productIdPlaceholder: string;
    readonly quantityLabel: string;
    readonly quantityPlaceholder: string;
    readonly unitLabel: string;
    readonly unitPlaceholder: string;
    readonly noteLabel: string;
    readonly notePlaceholder: string;
    readonly submitReceive: string;
    readonly submitIssue: string;
    readonly submitTransfer: string;
    readonly submitting: string;
    readonly successMovementTitle: string;
    readonly successTransferTitle: string;
    readonly onHandAfterLabel: string;
    readonly availableAfterLabel: string;
    readonly idempotencyKeyLabel: string;
  };
  readonly movements: {
    readonly title: string;
    readonly empty: string;
    readonly warehouseFilter: string;
    readonly productFilter: string;
    readonly typeFilter: string;
    readonly types: {
      readonly RECEIPT: string;
      readonly ISSUE: string;
      readonly TRANSFER_OUT: string;
      readonly TRANSFER_IN: string;
      readonly ADJUSTMENT_IN: string;
      readonly ADJUSTMENT_OUT: string;
    };
    readonly columns: {
      readonly occurredAt: string;
      readonly type: string;
      readonly direction: string;
      readonly warehouse: string;
      readonly product: string;
      readonly quantity: string;
      readonly reference: string;
      readonly note: string;
    };
  };
}

export const MESSAGES: Record<Locale, InventoryMessages> = {
  tr: {
    appTitle: 'Keyzone ERP',
    moduleTitle: 'Stok ve Depo Yönetimi',
    moduleSubtitle:
      'Hareket tabanlı (append-only ledger) çok kiracılı envanter çalışma alanı',
    localeLabel: 'Dil',
    tokenLabel: 'Erişim Anahtarı (JWT)',
    tokenPlaceholder: 'Bearer JWT yapıştırın...',
    applyToken: 'Uygula',
    tabsAriaLabel: 'Envanter ekranları',
    tabs: {
      warehouses: 'Depolar',
      balances: 'Stok Bakiyeleri',
      operations: 'Giriş / Çıkış / Transfer',
      movements: 'Hareket Geçmişi',
    },
    common: {
      loading: 'Veriler yükleniyor...',
      retry: 'Tekrar Dene',
      refresh: 'Yenile',
      nextPage: 'Sonraki Sayfa',
      firstPage: 'İlk Sayfaya Dön',
      traceId: 'İzleme No (Trace ID)',
      yes: 'Evet',
      no: 'Hayır',
      all: 'Tümü',
      optional: 'İsteğe bağlı',
      idempotentReplayNotice:
        'Aynı Idempotency-Key ile tekrar gönderildiği için mükerrer kayıt oluşturulmadan önceki sonuç döndürüldü.',
    },
    warehouses: {
      listTitle: 'Kayıtlı Depolar',
      empty: 'Henüz kayıtlı depo bulunmuyor. Sağdaki formdan ilk depoyu oluşturun.',
      createTitle: 'Yeni Depo Oluştur',
      codeLabel: 'Depo Kodu',
      codePlaceholder: 'Örn: WH-IST-01',
      nameLabel: 'Depo Adı',
      namePlaceholder: 'Örn: İstanbul Merkez Depo',
      allowNegativeLabel: 'Negatif stoka izin ver',
      submitCreate: 'Depo Oluştur',
      creating: 'Oluşturuluyor...',
      createdSuccess: 'Depo başarıyla oluşturuldu:',
      statusActive: 'Aktif',
      statusInactive: 'Pasif',
      negativeAllowedBadge: 'Negatif İzinli',
      negativeBlockedBadge: 'Negatif Kapalı',
      onlyActiveFilter: 'Yalnızca aktif depolar',
      columns: {
        code: 'Kod',
        name: 'Depo Adı',
        status: 'Durum',
        negativePolicy: 'Negatif Stok Politikası',
      },
    },
    balances: {
      title: 'Güncel Stok Bakiyeleri',
      empty: 'Seçilen filtrelere uygun stok bakiyesi bulunamadı.',
      warehouseFilter: 'Depo Filtresi',
      productFilter: 'Ürün Kodu / ID',
      productPlaceholder: 'Örn: PROD-001',
      onlyPositiveFilter: 'Yalnızca pozitif eldeki stoklar',
      columns: {
        warehouse: 'Depo',
        product: 'Ürün',
        onHand: 'Eldeki (On Hand)',
        reserved: 'Rezerve',
        available: 'Kullanılabilir',
        updatedAt: 'Son Güncelleme',
      },
    },
    operations: {
      modeAriaLabel: 'Stok hareket türü seçimi',
      receiveTab: 'Stok Girişi',
      issueTab: 'Stok Çıkışı',
      transferTab: 'Depolar Arası Transfer',
      warehouseLabel: 'Depo',
      fromWarehouseLabel: 'Kaynak Depo',
      toWarehouseLabel: 'Hedef Depo',
      selectWarehousePlaceholder: 'Depo seçin...',
      productIdLabel: 'Ürün ID',
      productIdPlaceholder: 'Örn: PROD-001',
      quantityLabel: 'Miktar (Ondalık Metin)',
      quantityPlaceholder: 'Örn: 25.5',
      unitLabel: 'Ölçü Birimi',
      unitPlaceholder: 'Örn: ADET, KG',
      noteLabel: 'Açıklama / Not',
      notePlaceholder: 'İrsaliye veya işlem notu...',
      submitReceive: 'Stok Girişi Kaydet',
      submitIssue: 'Stok Çıkışı Kaydet',
      submitTransfer: 'Transferi Kaydet',
      submitting: 'İşleniyor...',
      successMovementTitle: 'Stok hareketi kaydedildi',
      successTransferTitle: 'Depolar arası transfer tamamlandı',
      onHandAfterLabel: 'İşlem Sonrası Eldeki',
      availableAfterLabel: 'İşlem Sonrası Kullanılabilir',
      idempotencyKeyLabel: 'Aktif Idempotency-Key',
    },
    movements: {
      title: 'Stok Hareket Geçmişi (Değiştirilemez Defter)',
      empty: 'Filtrelere uygun stok hareketi kaydı bulunamadı.',
      warehouseFilter: 'Depo Filtresi',
      productFilter: 'Ürün ID Filtresi',
      typeFilter: 'Hareket Tipi',
      types: {
        RECEIPT: 'Mal Girişi',
        ISSUE: 'Mal Çıkışı',
        TRANSFER_OUT: 'Transfer Çıkışı',
        TRANSFER_IN: 'Transfer Girişi',
        ADJUSTMENT_IN: 'Sayım Fazlası (+)',
        ADJUSTMENT_OUT: 'Sayım Eksiği (-)',
      },
      columns: {
        occurredAt: 'İşlem Zamanı',
        type: 'Tip',
        direction: 'Yön',
        warehouse: 'Depo',
        product: 'Ürün',
        quantity: 'Miktar',
        reference: 'Referans',
        note: 'Not',
      },
    },
  },
  en: {
    appTitle: 'Keyzone ERP',
    moduleTitle: 'Inventory & Warehouse Management',
    moduleSubtitle:
      'Movement-based (append-only ledger) multi-tenant inventory workspace',
    localeLabel: 'Language',
    tokenLabel: 'Access Token (JWT)',
    tokenPlaceholder: 'Paste Bearer JWT...',
    applyToken: 'Apply',
    tabsAriaLabel: 'Inventory screens',
    tabs: {
      warehouses: 'Warehouses',
      balances: 'Stock Balances',
      operations: 'Receive / Issue / Transfer',
      movements: 'Movement History',
    },
    common: {
      loading: 'Loading data...',
      retry: 'Retry',
      refresh: 'Refresh',
      nextPage: 'Next Page',
      firstPage: 'Back to First Page',
      traceId: 'Trace ID',
      yes: 'Yes',
      no: 'No',
      all: 'All',
      optional: 'Optional',
      idempotentReplayNotice:
        'Replayed with the same Idempotency-Key; returned previous outcome without creating a duplicate record.',
    },
    warehouses: {
      listTitle: 'Registered Warehouses',
      empty: 'No warehouses found yet. Create your first warehouse using the form.',
      createTitle: 'Create New Warehouse',
      codeLabel: 'Warehouse Code',
      codePlaceholder: 'e.g. WH-IST-01',
      nameLabel: 'Warehouse Name',
      namePlaceholder: 'e.g. Istanbul Central Warehouse',
      allowNegativeLabel: 'Allow negative stock',
      submitCreate: 'Create Warehouse',
      creating: 'Creating...',
      createdSuccess: 'Warehouse created successfully:',
      statusActive: 'Active',
      statusInactive: 'Inactive',
      negativeAllowedBadge: 'Negative Allowed',
      negativeBlockedBadge: 'Negative Blocked',
      onlyActiveFilter: 'Only active warehouses',
      columns: {
        code: 'Code',
        name: 'Warehouse Name',
        status: 'Status',
        negativePolicy: 'Negative Stock Policy',
      },
    },
    balances: {
      title: 'Current Stock Balances',
      empty: 'No stock balances matched the selected filters.',
      warehouseFilter: 'Warehouse Filter',
      productFilter: 'Product Code / ID',
      productPlaceholder: 'e.g. PROD-001',
      onlyPositiveFilter: 'Only positive on-hand stock',
      columns: {
        warehouse: 'Warehouse',
        product: 'Product',
        onHand: 'On Hand',
        reserved: 'Reserved',
        available: 'Available',
        updatedAt: 'Last Updated',
      },
    },
    operations: {
      modeAriaLabel: 'Stock operation mode selector',
      receiveTab: 'Receive Stock',
      issueTab: 'Issue Stock',
      transferTab: 'Warehouse Transfer',
      warehouseLabel: 'Warehouse',
      fromWarehouseLabel: 'Source Warehouse',
      toWarehouseLabel: 'Target Warehouse',
      selectWarehousePlaceholder: 'Select warehouse...',
      productIdLabel: 'Product ID',
      productIdPlaceholder: 'e.g. PROD-001',
      quantityLabel: 'Quantity (Decimal Text)',
      quantityPlaceholder: 'e.g. 25.5',
      unitLabel: 'Unit of Measure',
      unitPlaceholder: 'e.g. PCS, KG',
      noteLabel: 'Note',
      notePlaceholder: 'Waybill or movement note...',
      submitReceive: 'Record Stock Receipt',
      submitIssue: 'Record Stock Issue',
      submitTransfer: 'Record Transfer',
      submitting: 'Processing...',
      successMovementTitle: 'Stock movement recorded',
      successTransferTitle: 'Warehouse transfer completed',
      onHandAfterLabel: 'On Hand After',
      availableAfterLabel: 'Available After',
      idempotencyKeyLabel: 'Active Idempotency-Key',
    },
    movements: {
      title: 'Stock Movement History (Immutable Ledger)',
      empty: 'No stock movements matched the selected filters.',
      warehouseFilter: 'Warehouse Filter',
      productFilter: 'Product ID Filter',
      typeFilter: 'Movement Type',
      types: {
        RECEIPT: 'Receipt',
        ISSUE: 'Issue',
        TRANSFER_OUT: 'Transfer Out',
        TRANSFER_IN: 'Transfer In',
        ADJUSTMENT_IN: 'Adjustment In (+)',
        ADJUSTMENT_OUT: 'Adjustment Out (-)',
      },
      columns: {
        occurredAt: 'Occurred At',
        type: 'Type',
        direction: 'Direction',
        warehouse: 'Warehouse',
        product: 'Product',
        quantity: 'Quantity',
        reference: 'Reference',
        note: 'Note',
      },
    },
  },
};
