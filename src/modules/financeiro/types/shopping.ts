export interface ShoppingCategory {
  id: string;
  ownerUid: string;
  coupleId: string;
  name: string;
  isShared: boolean;
  isDefault: boolean;
  sortOrder: number;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface ShoppingItem {
  id: string;
  ownerUid: string;
  coupleId: string;
  name: string;
  normalizedName: string;
  categoryId: string;
  categoryName: string;
  isShared: boolean;
  checked: boolean;
  checkedByUid: string;
  checkedAt: string;
  addedByUid: string;
  addedByName: string;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface ShoppingCatalogEntry {
  id: string;
  ownerUid: string;
  coupleId: string;
  name: string;
  normalizedName: string;
  categoryId: string;
  categoryName: string;
  isShared: boolean;
  usageCount: number;
  lastAddedAt: string;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface ShoppingPendingOp {
  opKey: string;
  entity: 'category' | 'item' | 'catalog';
  action: 'upsert' | 'delete';
  scope: 'personal' | 'shared';
  docId: string;
  coupleId?: string;
  queuedAt: string;
}
