import 'fake-indexeddb/auto';
import { uuidv7 } from '@chantier/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { LocalDb, PendingDataError, SyncClient, TransportError } from '../src';
import { FakeServer } from './fake-server';

let db: LocalDb;
let server: FakeServer;
let client: SyncClient;

const projectId = uuidv7();
const workerId = uuidv7();
const attendance = (overrides: Record<string, unknown> = {}) => ({
  projectId,
  workerId,
  date: '2026-11-11',
  status: 'present' as const,
  ...overrides,
});

beforeEach(async () => {
  db = new LocalDb(`test-${uuidv7()}`);
  server = new FakeServer();
  client = new SyncClient(db, server, { pushBatchSize: 3 });
  await client.bindUser(uuidv7());
});

describe('écritures locales', () => {
  it('enregistre la ligne et sa mutation ensemble, sans réseau', async () => {
    const id = await client.create('attendance', attendance());

    const row = await db.attendance.get(id);
    expect(row).toMatchObject({ status: 'present', serverSeq: null, deletedAt: null });
    const outbox = await db.outbox.toArray();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ op: 'create', entityId: id, status: 'pending', attempts: 0 });
    expect(server.pushCalls).toBe(0);
  });

  it('refuse une donnée invalide sans rien écrire', async () => {
    await expect(client.create('attendance', attendance({ date: '11/11/2026' }))).rejects.toThrow();
    expect(await db.attendance.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });

  it('regroupe les corrections tant que la mutation n’est pas partie', async () => {
    const id = await client.create('attendance', attendance());
    await client.update('attendance', id, { status: 'absent' });
    await client.update('attendance', id, { status: 'demi_journee', overtimeHours: 1 });

    const outbox = await db.outbox.toArray();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.payload).toMatchObject({ status: 'demi_journee', overtimeHours: 1 });
    expect((await db.attendance.get(id))?.status).toBe('demi_journee');
  });

  it('ne modifie JAMAIS une mutation déjà envoyée (réponse perdue)', async () => {
    const id = await client.create('attendance', attendance());
    server.failNextPush = 'after'; // le serveur applique, la réponse se perd
    await client.sync();

    await client.update('attendance', id, { status: 'absent' });

    const outbox = await db.outbox.orderBy('localSeq').toArray();
    expect(outbox).toHaveLength(2);
    expect(outbox[0]!.payload).toMatchObject({ status: 'present' }); // intacte
    expect(outbox[1]).toMatchObject({ op: 'update', payload: { status: 'absent' } });

    await client.sync();
    expect(server.rows.get(`attendance:${id}`)?.data.status).toBe('absent');
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('synchronisation', () => {
  it('envoie par lots dans l’ordre de saisie, puis vide la file', async () => {
    for (let day = 1; day <= 7; day++) {
      await client.create('attendance', attendance({ date: `2026-11-0${day}` }));
    }
    const report = await client.sync();

    expect(report.pushed).toBe(7);
    expect(server.pushCalls).toBe(3); // lots de 3
    expect(await db.outbox.count()).toBe(0);
    expect(client.getStatus()).toMatchObject({ phase: 'idle', lastError: null });
    expect(client.getStatus().lastSyncedAt).not.toBeNull();
  });

  it('sans réseau : rien n’est perdu, l’état passe en erreur, le renvoi réussit', async () => {
    const id = await client.create('attendance', attendance());
    server.failNextPush = 'before';
    await client.sync();

    expect(client.getStatus().lastError).toBe('network');
    expect(await db.outbox.count()).toBe(1);
    expect(await db.attendance.get(id)).toBeDefined();

    await client.sync();
    expect(client.getStatus().lastError).toBeNull();
    expect(await db.outbox.count()).toBe(0);
    expect(server.appliedCount).toBe(1);
  });

  it('coupure en plein envoi : le renvoi ne crée aucun doublon', async () => {
    await client.create('attendance', attendance({ date: '2026-11-01' }));
    await client.create('attendance', attendance({ date: '2026-11-02' }));
    server.failNextPush = 'after';
    await client.sync();
    expect(await db.outbox.count()).toBe(2); // toujours en attente côté téléphone

    await client.sync();
    expect(await db.outbox.count()).toBe(0);
    expect(server.appliedCount).toBe(2); // appliquées une seule fois
    expect(server.rows.size).toBe(2);
  });

  it('coupure pendant le pull : le curseur ne bouge pas et on reprend', async () => {
    server.remoteWrite('worker', uuidv7(), { name: 'Modou Fall' });
    server.failNextPull = true;
    await client.sync();
    expect(await db.worker.count()).toBe(0);
    expect(client.getStatus().lastError).toBe('network');

    await client.sync();
    expect(await db.worker.count()).toBe(1);
  });

  it('pagine le pull jusqu’au bout', async () => {
    const small = new SyncClient(db, server, { pullLimit: 2 });
    for (let i = 0; i < 5; i++) server.remoteWrite('worker', uuidv7(), { name: `Ouvrier ${i}` });
    const report = await small.sync();
    expect(report.pulled).toBe(5);
    expect(await db.worker.count()).toBe(5);
  });

  it('un appel pendant une synchro en cours partage le même passage', async () => {
    await client.create('attendance', attendance());
    const [a, b] = await Promise.all([client.sync(), client.sync()]);
    expect(a).toBe(b);
    expect(server.pushCalls).toBe(1);
  });
});

describe('conflits et refus', () => {
  it('un pull n’écrase pas une saisie locale en attente', async () => {
    const id = uuidv7();
    server.remoteWrite('worker', id, { name: 'Modou Fall', trade: 'maçon' });
    await client.sync();

    // Hors ligne : je corrige le poste. Pendant ce temps, un collègue corrige le nom.
    await client.update('worker', id, { trade: 'coffreur' });
    server.remoteWrite('worker', id, { name: 'Modou FALL' });
    server.failNextPush = 'before';
    await client.sync(); // le push échoue, donc pas de pull

    // Le réseau revient à moitié : simulons un pull seul avant le push.
    const pullOnly = new SyncClient(db, {
      push: () => Promise.reject(new Error('x')),
      pull: server.pull.bind(server),
      fetchRows: server.fetchRows.bind(server),
    });
    await (pullOnly as unknown as { pullAll(r: object): Promise<void> }).pullAll({ pulled: 0 });

    const row = await db.worker.get(id);
    expect(row).toMatchObject({ name: 'Modou FALL', trade: 'coffreur' }); // les deux changements

    await client.sync();
    expect(server.rows.get(`worker:${id}`)?.data).toMatchObject({
      name: 'Modou FALL',
      trade: 'coffreur',
    });
  });

  it('un refus définitif reste visible dans la file, exportable, et peut être renvoyé', async () => {
    server.rejectEntity = { entity: 'attendance', code: 'forbidden' };
    const id = await client.create('attendance', attendance());
    const report = await client.sync();

    expect(report.rejected).toBe(1);
    const [entry] = await db.outbox.toArray();
    expect(entry).toMatchObject({ status: 'error', lastError: { code: 'forbidden' } });
    expect(await db.attendance.get(id)).toBeDefined(); // la saisie est conservée

    const dump = await client.exportOutbox();
    expect(dump.outbox).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(dump)).outbox[0].entityId).toBe(id);

    // La cause est corrigée côté serveur : on renvoie.
    server.rejectEntity = null;
    await client.retryFailed(entry!.localSeq!);
    expect((await db.outbox.toArray())[0]!.mutationId).not.toBe(entry!.mutationId);
    await client.sync();
    expect(await db.outbox.count()).toBe(0);
    expect(server.rows.has(`attendance:${id}`)).toBe(true);
  });

  it('doublon fusionné par le serveur : la ligne conservée remplace la copie locale', async () => {
    const canonical = uuidv7();
    server.remoteWrite('attendance', canonical, attendance({ status: 'absent' }));

    const localId = await client.create('attendance', attendance());
    server.mergeInto.set(localId, canonical);
    const report = await client.sync();

    expect(report.merged).toBe(1);
    expect(await db.attendance.get(localId)).toBeUndefined();
    expect(await db.attendance.get(canonical)).toMatchObject({ status: 'present' });
    expect(await db.attendance.count()).toBe(1);
  });
});

describe('changement de compte', () => {
  it('refuse tant que des saisies ne sont pas envoyées, puis vide la base locale', async () => {
    await client.create('attendance', attendance());
    await expect(client.bindUser(uuidv7())).rejects.toBeInstanceOf(PendingDataError);
    expect(await db.attendance.count()).toBe(1); // rien n'a été supprimé

    await client.sync();
    expect(await client.bindUser(uuidv7())).toBe('wiped');
    expect(await db.attendance.count()).toBe(0);
    expect((await client.exportOutbox()).cursor).toBe(0);
  });
});

describe('annulation d’une modification refusée', () => {
  it('revient à la version du serveur et garde les autres saisies en attente', async () => {
    const id = uuidv7();
    server.remoteWrite('worker', id, { name: 'Modou Fall', trade: 'maçon' });
    await client.sync();

    server.rejectEntity = { entity: 'worker', code: 'locked' };
    await client.update('worker', id, { trade: 'coffreur' });
    await client.sync();
    server.rejectEntity = null;
    const [failed] = await db.outbox.toArray();
    expect(failed).toMatchObject({ status: 'error' });
    expect(await db.worker.get(id)).toMatchObject({ trade: 'coffreur' });

    // Une autre correction, encore en attente, sur le même ouvrier.
    await client.update('worker', id, { phone: '+221770000000' });
    await client.discardFailed(failed!.localSeq!);

    expect(await db.worker.get(id)).toMatchObject({
      name: 'Modou Fall',
      trade: 'maçon',
      phone: '+221770000000',
    });
    const left = await db.outbox.toArray();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ status: 'pending', payload: { phone: '+221770000000' } });
  });

  it('une création refusée disparaît du téléphone, avec ses corrections', async () => {
    server.rejectEntity = { entity: 'attendance', code: 'forbidden' };
    const id = await client.create('attendance', attendance());
    await client.sync();
    await client.update('attendance', id, { status: 'absent' });
    const failed = (await db.outbox.toArray()).find((entry) => entry.status === 'error')!;

    await client.discardFailed(failed.localSeq!);

    expect(await db.attendance.get(id)).toBeUndefined();
    expect(await db.outbox.count()).toBe(0);
  });

  it('sans réseau : rien ne change et l’erreur est signalée', async () => {
    server.rejectEntity = { entity: 'attendance', code: 'forbidden' };
    const id = await client.create('attendance', attendance());
    await client.sync();
    const [failed] = await db.outbox.toArray();

    server.failNextFetch = true;
    await expect(client.discardFailed(failed!.localSeq!)).rejects.toBeInstanceOf(TransportError);
    expect(await db.attendance.get(id)).toBeDefined();
    expect(await db.outbox.count()).toBe(1);
  });
});

describe('périmètre du compte', () => {
  it('une nouvelle affectation fait repartir de zéro et ramène les lignes anciennes', async () => {
    const mine = uuidv7();
    const other = uuidv7();
    server.remoteWrite('project', mine, { name: 'Mon chantier' });
    server.remoteWrite('project', other, { name: 'Autre chantier' });
    server.hidden.add(other);
    server.scope = 'a';
    await client.sync();
    expect(await db.project.count()).toBe(1);

    // Affecté au second chantier : il ne change pas, mais entre dans le périmètre.
    server.hidden.delete(other);
    server.scope = 'b';
    await client.sync();
    expect(await db.project.get(other)).toMatchObject({ name: 'Autre chantier' });
  });

  it('une affectation retirée fait disparaître le chantier, pas les saisies en attente', async () => {
    const mine = uuidv7();
    const other = uuidv7();
    server.remoteWrite('project', mine, { name: 'Mon chantier' });
    server.remoteWrite('project', other, { name: 'Autre chantier' });
    server.scope = 'a';
    await client.sync();
    expect(await db.project.count()).toBe(2);

    server.failNextPush = 'before';
    const pendingId = await client.create('attendance', attendance({ projectId: other }));
    await client.sync(); // échec : la saisie reste en file

    server.hidden.add(other);
    server.scope = 'b';
    server.failNextPush = 'before'; // toujours pas de push : seul le pull compte ici
    const pullOnly = new SyncClient(db, {
      push: () => Promise.reject(new Error('x')),
      pull: server.pull.bind(server),
      fetchRows: server.fetchRows.bind(server),
    });
    await (pullOnly as unknown as { pullAll(r: object): Promise<void> }).pullAll({ pulled: 0 });

    expect(await db.project.get(other)).toBeUndefined();
    expect(await db.project.get(mine)).toBeDefined();
    expect(await db.attendance.get(pendingId)).toBeDefined();
  });

  it('signale depuis quand la plus ancienne saisie attend', async () => {
    expect(await client.oldestPendingAt()).toBeNull();
    let clock = new Date('2026-11-11T08:00:00Z');
    const timed = new SyncClient(db, server, { now: () => clock });
    const id = await timed.create('attendance', attendance());
    clock = new Date('2026-11-11T09:00:00Z');
    await timed.update('attendance', id, { status: 'absent' }); // regroupée
    expect(await timed.oldestPendingAt()).toBe('2026-11-11T08:00:00.000Z');
  });
});

describe('photos', () => {
  const jpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).buffer;
  const photo = () => ({
    projectId,
    caption: 'Coffrage poteau P3',
    takenAt: '2026-12-16T09:30:00.000Z',
  });

  it('la fiche part d’abord, le fichier ensuite ; rien ne se perd sans réseau', async () => {
    const id = await client.addPhoto(photo(), { data: jpeg(), type: 'image/jpeg' });
    expect(await client.pendingPhotoCount()).toBe(1);

    server.failNextPush = 'before';
    await client.sync();
    expect(server.files.size).toBe(0);
    expect(await client.pendingPhotoCount()).toBe(1);

    const report = await client.sync();
    expect(report.photosUploaded).toBe(1);
    expect(server.files.get(id)?.type).toBe('image/jpeg');
    expect(await client.pendingPhotoCount()).toBe(0);
    // Le fichier reste en cache pour l'affichage hors ligne.
    expect(await client.photoFile(id)).not.toBeNull();
    // La fiche reçue au passage suivant dit « envoyée ».
    await client.sync();
    expect((await db.photo.get(id))?.uploadStatus).toBe('envoyee');
  });

  it('coupure pendant l’envoi du fichier : on réessaie au passage suivant', async () => {
    const id = await client.addPhoto(photo(), { data: jpeg(), type: 'image/jpeg' });
    server.failNextUpload = 'network';
    await client.sync();
    expect(client.getStatus().lastError).toBe('network');
    expect(await client.pendingPhotoCount()).toBe(1);

    await client.sync();
    expect(server.files.has(id)).toBe(true);
  });

  it('fiche refusée : le fichier reste sur le téléphone', async () => {
    server.rejectEntity = { entity: 'photo', code: 'forbidden' };
    await client.addPhoto(photo(), { data: jpeg(), type: 'image/jpeg' });
    await client.sync();
    expect(server.files.size).toBe(0);
    expect(await client.pendingPhotoCount()).toBe(1);
  });

  it('une photo d’un autre téléphone est téléchargée puis gardée', async () => {
    const id = uuidv7();
    server.remoteWrite('photo', id, { ...photo(), uploadStatus: 'envoyee' });
    server.files.set(id, { data: jpeg(), type: 'image/jpeg' });
    await client.sync();

    expect(await client.photoFile(id)).not.toBeNull();
    server.files.clear();
    expect(await client.photoFile(id)).not.toBeNull(); // depuis le cache
  });

  it('un changement de compte est refusé tant qu’une photo n’est pas envoyée', async () => {
    await client.addPhoto(photo(), { data: jpeg(), type: 'image/jpeg' });
    await db.outbox.clear(); // la fiche est partie, pas le fichier
    await expect(client.bindUser(uuidv7())).rejects.toBeInstanceOf(PendingDataError);
  });
});
