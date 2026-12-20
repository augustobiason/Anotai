import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDeterministicCoupleSpaceId,
  buildDeterministicFriendSpaceId,
  buildDeterministicInviteCode,
  deriveContactsFromSpaces,
  isValidInviteCode,
  normalizeInviteCode,
  normalizeSharedSpace,
} from './sharedSpacesService';
import type { SharedSpace } from '../types/sharedSpaces';

test('buildDeterministicInviteCode produces valid stable ANT-* code', () => {
  const codeA = buildDeterministicInviteCode('user_abc_123');
  const codeB = buildDeterministicInviteCode('user_abc_123');
  const codeC = buildDeterministicInviteCode('user_xyz_999');

  assert.equal(codeA, codeB);
  assert.notEqual(codeA, codeC);
  assert.equal(isValidInviteCode(codeA), true);
  assert.match(codeA, /^ANT-[A-Z0-9]{6}$/);
});

test('normalizeInviteCode accepts bare alphanumeric codes and rejects invalid input', () => {
  assert.equal(normalizeInviteCode('ant-ab12cd'), 'ANT-AB12CD');
  assert.equal(normalizeInviteCode('ab12cd'), 'ANT-AB12CD');
  assert.equal(isValidInviteCode('ab12cd'), true);
  assert.equal(isValidInviteCode('123'), false);
});

test('deterministic friend and couple IDs are symmetric and Firestore-safe', () => {
  const id1 = buildDeterministicFriendSpaceId('uid_beta', 'uid_alpha');
  const id2 = buildDeterministicFriendSpaceId('uid_alpha', 'uid_beta');
  assert.equal(id1, id2);
  assert.match(id1, /^[a-zA-Z0-9_-]+$/);

  const cplId = buildDeterministicCoupleSpaceId('couple_123');
  assert.equal(cplId, 'cpl_couple_123');
});

test('normalizeSharedSpace validates required fields and bounds memberIds', () => {
  const invalid = normalizeSharedSpace('bad', { name: 'Sem membros', createdBy: 'u1', type: 'group', memberIds: [] });
  assert.equal(invalid, null);

  const valid = normalizeSharedSpace('grp_viagem', {
    id: 'grp_viagem',
    name: 'Viagem',
    type: 'group',
    createdBy: 'u1',
    memberIds: ['u1', 'u2', 'u2', 'u3'],
    memberNames: { u1: 'Você', u2: 'Ana', outsider: 'Ignorado' },
    clientCreatedAt: '2026-12-20T10:00:00.000Z',
    clientUpdatedAt: '2026-12-20T10:00:00.000Z',
  });

  assert.ok(valid);
  assert.deepEqual(valid.memberIds, ['u1', 'u2', 'u3']);
  assert.deepEqual(valid.memberNames, { u1: 'Você', u2: 'Ana' });
  assert.equal(valid.type, 'group');
});

test('deriveContactsFromSpaces keeps partner first and merges friend/group contacts', () => {
  const spaces: SharedSpace[] = [
    {
      id: 'frd_u1_u2',
      memberIds: ['u1', 'u2'],
      type: 'friend',
      name: 'Ana',
      createdBy: 'u1',
      memberNames: { u1: 'Você', u2: 'Ana' },
      clientCreatedAt: '2026-12-20T10:00:00.000Z',
      clientUpdatedAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
    },
    {
      id: 'grp_churrasco',
      memberIds: ['u1', 'u2', 'u3'],
      type: 'group',
      name: 'Churrasco',
      createdBy: 'u1',
      memberNames: { u1: 'Você', u2: 'Ana', u3: 'Lucas' },
      clientCreatedAt: '2026-12-20T10:00:00.000Z',
      clientUpdatedAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
    },
  ];

  const contacts = deriveContactsFromSpaces(
    spaces,
    'u1',
    { partnerUid: 'u3', partnerEmail: 'lucas@exemplo.com', partnerName: 'Lucas' },
    { u2: 'ana@exemplo.com' }
  );

  assert.equal(contacts.length, 2);
  assert.equal(contacts[0].uid, 'u3');
  assert.equal(contacts[0].isCouplePartner, true);
  assert.equal(contacts[0].email, 'lucas@exemplo.com');
  assert.equal(contacts[1].uid, 'u2');
  assert.equal(contacts[1].isCouplePartner, false);
  assert.equal(contacts[1].friendSpaceId, 'frd_u1_u2');
  assert.equal(contacts[1].email, 'ana@exemplo.com');
});
