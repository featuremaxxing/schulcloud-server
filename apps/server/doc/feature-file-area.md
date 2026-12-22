# Feature „Dateibereich“

Stand, Funktionsweise, Grenzen und Gedanken zur Übernahme in die NBC. Stand: 22.12.2026.

## Stand der Branches

- **Auf main**, seit 29./30.09.2026:
  - WebDAV-Netzlaufwerk, Bereichstyp „Dateien“, Element „Datei-Bereich“, Verschieben ohne neue Datei-ID
  - schulcloud-server [#11](https://github.com/featuremaxxing/schulcloud-server/pull/11)–[#14](https://github.com/featuremaxxing/schulcloud-server/pull/14), nuxt-client [#20](https://github.com/featuremaxxing/nuxt-client/pull/20)–[#23](https://github.com/featuremaxxing/nuxt-client/pull/23), file-storage [#4](https://github.com/featuremaxxing/file-storage/pull/4)
- **Auf main**, seit 22.12.2026:
  - Ordner im Netzlaufwerk anlegen, umbenennen und verschieben, in schulcloud-server [#22](https://github.com/featuremaxxing/schulcloud-server/pull/22)
  - Dateien und Ordner mit Umlauten im Finder löschen, kopieren und verschieben, in schulcloud-server [#23](https://github.com/featuremaxxing/schulcloud-server/pull/23)
  - Seite „Netzlaufwerk“: Text zu Ordnern ergänzt, Fehler beim Kopieren des Passworts behoben, in nuxt-client [#31](https://github.com/featuremaxxing/nuxt-client/pull/31)
- **Offen:**
  - ZIP-Download eines ganzen Bereichs und „Entpacken“, in nuxt-client [#24](https://github.com/featuremaxxing/nuxt-client/pull/24) und file-storage [#5](https://github.com/featuremaxxing/file-storage/pull/5)
  - Stand 22.12.: Der Branch in nuxt-client liegt 31 Commits hinter main und braucht ein Rebase. Der in file-storage ist auf dem Stand von main.
- **Verworfen:**
  - Unterordner direkt in file-storage, in nuxt-client [#18](https://github.com/featuremaxxing/nuxt-client/pull/18) und file-storage [#3](https://github.com/featuremaxxing/file-storage/pull/3)
  - Ersetzt durch Ordner im Server
- **Testinstanz:** https://nbc.almostready.dev läuft mit dem Stand von main (22.12.2026). Sie wird von Hand aktualisiert, ein Merge auf main ändert dort nichts.

## So funktioniert es

- **Bereichstyp:** `layout: "files"`, Flag `FEATURE_BOARD_FILE_AREA_ENABLED`, nur in Räumen. Statt Spalten und Karten enthält ein Dateibereich beliebig tief verschachtelte Ordner (`FileAreaFolder`, Board-Knoten im Server, siehe `modules/board/domain/file-area-folder.do.ts`).
- **Dateien** liegen weiter in files-storage, ihr Eltern-Objekt ist der Ordner oder der Bereich.
  - Der Client lädt und schreibt sie direkt dort und meldet die Änderung danach dem Server (`FileAreaUc.notifyFilesChanged`).
  - Der Server verteilt sie live per Socket an alle offenen Ansichten.
- **Ansicht** wie im Finder: Spalten nebeneinander, rechts die Dateidetails.
- **Rechte** wie bei Bereichen: Wer bearbeiten darf, legt Ordner an und lädt hoch. Schüler:innen lesen.
- **Element „Datei-Bereich“** (`fileAreaLink`): verlinkt auf normalen Karten eine Datei oder einen Ordner des Raums.
  - Ein Ordner erscheint als Baum, bis Tiefe 3 und höchstens 50 Unterordner.
  - Ist er größer, erscheint ein Link.
- **Netzlaufwerk (WebDAV)** (`modules/board/webdav`):
  - Eigenes Flag `FEATURE_WEBDAV_ENABLED`, zusätzlich zum Flag des Dateibereichs.
  - Nur für Lehrkräfte, die Anmeldung läuft über ein App-Passwort.
  - Es zeigt Räume → Dateibereiche → Ordner. Räume ohne Dateibereich erscheinen nicht.
  - Ordner lassen sich anlegen, umbenennen und verschieben, auch in einen anderen Dateibereich. Links auf Karten folgen.
  - Ein neuer Ordner direkt in einem Raum wird ein neuer Dateibereich. Er ist zuerst ein Entwurf, wie in der Web-App.
  - Umlaute gibt es in zwei Unicode-Formen (NFC und NFD), und macOS schickt beide, auch für dieselbe Datei. Der Server vergleicht deshalb alle Namen als NFC (`normalizeName` in `webdav-names.ts`).
  - Beim Verschieben behält die Datei ihre ID. Dafür ist der Move-Endpunkt in file-storage nötig.
- **Raum kopieren** kopiert Ordner und Dateien mit. Links auf Karten zeigen danach auf die Kopien.
- **Löschen** entfernt die Dateien in files-storage mit.

## Wo der Code liegt

Die Dateien selbst liegen nicht im Repo, sondern zur Laufzeit in files-storage (S3). Ihr Eltern-Objekt ist ein Ordner oder der Bereich.

### schulcloud-server

Grundpfad: [`apps/server/src/modules/`](../src/modules/)

| Was | Wo |
|---|---|
| Ordner (Domain-Objekt) | [`board/domain/file-area-folder.do.ts`](../src/modules/board/domain/file-area-folder.do.ts) |
| Element „Datei-Bereich“ auf Karten | [`board/domain/file-area-link-element.do.ts`](../src/modules/board/domain/file-area-link-element.do.ts) |
| REST-Endpunkte | [`board/controller/file-area.controller.ts`](../src/modules/board/controller/file-area.controller.ts), DTOs in [`board/controller/dto/file-area/`](../src/modules/board/controller/dto/file-area/) |
| Logik (Dateibereich und Ordner anlegen, umbenennen, verschieben, `notifyFilesChanged`) | [`board/uc/file-area.uc.ts`](../src/modules/board/uc/file-area.uc.ts) |
| Links auf Karten ziehen beim Verschieben mit | [`board/service/file-area-link.service.ts`](../src/modules/board/service/file-area-link.service.ts) |
| Live-Updates per Socket | [`board/service/file-area-notifier.service.ts`](../src/modules/board/service/file-area-notifier.service.ts) |
| Raum kopieren und Löschen | [`board/service/internal/board-node-copy.service.ts`](../src/modules/board/service/internal/board-node-copy.service.ts), [`board-node-delete-hooks.service.ts`](../src/modules/board/service/internal/board-node-delete-hooks.service.ts) |
| Netzlaufwerk (WebDAV): Controller, Handler, Sperren, macOS-Hilfsdateien, Anmeldung | [`board/webdav/`](../src/modules/board/webdav/), Modul in [`board/board-webdav-api.module.ts`](../src/modules/board/board-webdav-api.module.ts) |
| App-Passwörter | eigenes Modul [`app-password/`](../src/modules/app-password/) |
| Feature-Flag `FEATURE_BOARD_FILE_AREA_ENABLED` | [`board/board.config.ts`](../src/modules/board/board.config.ts) |
| Feature-Flag `FEATURE_WEBDAV_ENABLED` | [`board/webdav/webdav.config.ts`](../src/modules/board/webdav/webdav.config.ts), für die App-Passwörter [`app-password/app-password.config.ts`](../src/modules/app-password/app-password.config.ts) |
| API-Tests | `board/controller/api-test/file-area*.api.spec.ts`, [`board/webdav/api-test/`](../src/modules/board/webdav/api-test/), [`room/api/test/room-copy-file-area.api.spec.ts`](../src/modules/room/api/test/room-copy-file-area.api.spec.ts) |

### nuxt-client

Grundpfad: [`src/modules/`](https://github.com/featuremaxxing/nuxt-client/tree/main/src/modules)

| Was | Wo |
|---|---|
| Finder-Ansicht (Spalten, Dateidetails) | [`feature/board-file-area/`](https://github.com/featuremaxxing/nuxt-client/tree/main/src/modules/feature/board-file-area): `FileAreaBoard.vue`, `FileAreaColumn.vue`, `FileAreaFileDetails.vue` |
| Daten, API und Socket | [`data/board-file-area/`](https://github.com/featuremaxxing/nuxt-client/tree/main/src/modules/data/board-file-area): `file-area-api.ts`, `file-area-state.ts`, `file-area-socket.ts` |
| Element „Datei-Bereich“ (Baum, Auswahldialog) | [`feature/board-file-area-link-element/`](https://github.com/featuremaxxing/nuxt-client/tree/main/src/modules/feature/board-file-area-link-element) |
| Kachel im Raum | [`feature/room/RoomFileAreaItem.vue`](https://github.com/featuremaxxing/nuxt-client/blob/main/src/modules/feature/room/RoomFileAreaItem.vue) |
| Bereichstyp beim Anlegen wählen | [`ui/room-details/SelectBoardLayoutDialog.vue`](https://github.com/featuremaxxing/nuxt-client/blob/main/src/modules/ui/room-details/SelectBoardLayoutDialog.vue) |
| Seite „Netzlaufwerk“ (App-Passwörter) | [`page/webdav/WebDavAccess.page.vue`](https://github.com/featuremaxxing/nuxt-client/blob/main/src/modules/page/webdav/WebDavAccess.page.vue), [`data/app-password/`](https://github.com/featuremaxxing/nuxt-client/tree/main/src/modules/data/app-password) |
| Einstieg auf der Board-Seite | [`page/board/ColumnBoard.page.vue`](https://github.com/featuremaxxing/nuxt-client/blob/main/src/modules/page/board/ColumnBoard.page.vue) |

### file-storage

Nur der Move-Endpunkt aus [#4](https://github.com/featuremaxxing/file-storage/pull/4): Beim Verschieben behält eine Datei ihre ID. Grundpfad: [`src/modules/files-storage/`](https://github.com/featuremaxxing/file-storage/tree/main/src/modules/files-storage)

- `api/controller/files-storage.controller.ts`
- `api/uc/files-storage.uc.ts`
- `domain/service/files-storage.service.ts`
- `domain/file-record.do.ts`
- Test: `domain/service/files-storage-move.service.spec.ts`

## Grenzen heute

- **Kontingent:** Es gibt kein Speicher-Kontingent pro Raum oder Schule.
- **Dateien eines Ordners:** Sie kommen alle in einer Abfrage, ohne Seitenaufteilung. Die files-storage-Doku sagt „defaults to 10“, ohne `limit` kommt aber alles.
- **Ordnerbaum:** Er wird bei jedem Öffnen komplett geladen. Hunderte Ordner gehen, Tausende würden spürbar langsam.
- **Fehlende Funktionen:** keine Suche, keine Versionen, kein Papierkorb im Dateibereich. Schüler:innen können nicht hochladen.
- **Netzlaufwerk:**
  - Räume lassen sich nur in der Web-App anlegen, umbenennen und löschen. Dateibereiche lassen sich nur dort löschen.
  - Ein Ordner lässt sich nicht auf die Raumebene ziehen und damit zum Dateibereich machen.
  - Ordner lassen sich nicht in Räume einer anderen Schule verschieben, weil die Dateien pro Schule gespeichert sind.
  - Sperren und macOS-Hilfsdateien (`._*`, `.DS_Store`) leben nur im Arbeitsspeicher eines Server-Prozesses.
  - Sperren werden nur zum Schein vergeben. Gleichzeitiges Bearbeiten über Web und Laufwerk ist nicht geschützt.
- **Löschen:** Es läuft im Hintergrund, ohne Wiederholung. Schlägt es fehl, bleiben die Dateien in S3 liegen.
- **Noch nicht geprüft:** wie sich Virenscan-Status und Collabora-Bearbeitung bei Dateien im Dateibereich verhalten.

## Was bei einer Übernahme in die NBC zu beachten wäre

1. **Produktfrage zuerst:** Die NBC hat schon das Element „Ordner“ auf Karten und die alten Kurs-Dateien. Ein dritter Ort für Dateien braucht eine klare Abgrenzung und eine Migrationsidee.
2. **Speicher und Kosten:**
   - Kontingente pro Schule oder Raum, Anzeige der Ordnergröße.
   - Raumkopien kopieren alle Dateien physisch. Bei Landesgröße gehört das in einen Hintergrundjob mit Fortschrittsanzeige.
3. **Mehrere Server-Instanzen:**
   - Der WebDAV-Zustand (Sperren, Hilfsdateien) muss in einen gemeinsamen Speicher, z. B. Redis oder Mongo.
   - Der Durchsatz der Live-Updates über die Mongo-Collection des Socket-Adapters muss unter Last geprüft werden.
4. **Seiten statt alles auf einmal:**
   - Dateien seitenweise laden.
   - Den Ordnerbaum nur für die geöffneten Ebenen laden.
   - Im Laufwerk die Pfade zwischenspeichern.
5. **Sicherheit und Datenschutz:**
   - App-Passwörter sind eine neue Art Zugangsdaten. Sie brauchen Rate-Limits, Ablauf, Widerruf durch Admins und ein Audit-Log.
   - Nötig sind ein Datenschutz- und ein Sicherheits-Review.
   - Der Betrieb muss Ingress/nginx für WebDAV-Methoden und große Uploads freischalten.
6. **Abhängigkeit file-storage:**
   - Der Move-Endpunkt (Datei behält ihre ID) ist eine Fork-Änderung und müsste zuerst upstream.
   - Für ZIP gilt dasselbe. Große ZIPs sollten im Hintergrund entstehen, nicht im Request.
7. **Aufräumen:** Ein Abgleich soll verwaiste Dateien finden, und das Löschen soll bei Fehlern wiederholt werden.
8. **Umfang:**
   - Etwa +7.000 Zeilen Server (davon etwa 3.800 WebDAV), +4.200 Zeilen Client und +180 Zeilen file-storage.
   - Der eigentliche Aufwand für die Übernahme sind das Review, die Feature-Flags, Tests mit echten Clients (Finder, Windows, iOS) und die Punkte 2 bis 7.
