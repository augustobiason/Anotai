export interface ShoppingList {
  id: string;
  ownerUid: string;
  coupleId: string;
  name: string;
  isShared: boolean;
  isDefault: boolean;
  sortOrder: number;
  archived: boolean;
  deletedAt?: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface ShoppingCategory {
  id: string;
  ownerUid: string;
  coupleId: string;
  name: string;
  isShared: boolean;
  isDefault: boolean;
  sortOrder: number;
  order?: number;
  createdBy?: string;
  deletedAt?: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface ShoppingItem {
  id: string;
  listId: string;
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
  createdBy?: string;
  order?: number;
  deletedAt?: number | null;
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
  deletedAt?: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface ShoppingPendingOp {
  opKey: string;
  entity: 'list' | 'category' | 'item' | 'catalog';
  action: 'upsert' | 'delete';
  scope: 'personal' | 'shared';
  docId: string;
  listId?: string;
  coupleId?: string;
  queuedAt: string;
}
