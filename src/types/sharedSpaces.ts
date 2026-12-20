export type SharedSpaceType = 'couple' | 'friend' | 'group';

export interface SharedSpace {
  id: string;
  memberIds: string[];
  type: SharedSpaceType;
  name: string;
  createdBy: string;
  memberNames: Record<string, string>;
  legacyCoupleId?: string;
  inviteCode?: string;
  clientCreatedAt: string;
  clientUpdatedAt: string;
  createdAt?: string;
  updatedAt: string;
}

export interface SharedPersonContact {
  uid: string;
  displayName: string;
  email?: string;
  inviteCode?: string;
  friendSpaceId?: string;
  isCouplePartner: boolean;
}

export interface ResolvedInviteUser {
  uid: string;
  displayName: string;
  email?: string;
  inviteCode?: string;
}
