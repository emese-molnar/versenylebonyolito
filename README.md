# Általános versenylebonyolító rendszer

Webes alkalmazás amatőr és hobbi versenyek (csocsó, darts stb.) szervezéséhez:
nevezés, sorsolás, ágrajz, eredményrögzítés, automatikus továbbjutás, tabellák,
publikus élő eredménylink és játékosprofilok.

Technológia: Node.js + Express (backend, REST API, JSON), MySQL 8 (adatbázis),
HTML + CSS + JavaScript Fetch API (frontend). Külső csomag csak az `express` és a `mysql2`.

## Telepítés és indítás

1. **Adatbázis létrehozása.** MySQL Workbench-ben: *File → Open SQL Script* → `database/schema.sql` → villám ikon (Execute).
   Parancssorból: `mysql -u root -p < database/schema.sql`.
   A szkript törli és újraépíti a `versenylebonyolito` adatbázist.
2. **Beállítások.** Másold le a `.env.example` fájlt `.env` néven, és írd be a MySQL jelszavadat.
   Az `APP_SECRET` értéke tetszőleges hosszú szöveg lehet.
3. **Csomagok:** `npm install`
4. **Indítás:** `npm start`, majd böngészőben: http://localhost:3000
5. *(Nem kötelező)* **Bemutató adatok:** `npm run demo`. Létrehoz egy `demo` / `demo1234` fiókot és öt versenyt különböző állapotban.

**Tesztek – gyors futtatás (SQLite):** `npm test`. Memóriabeli SQLite adatbázissal fut, MySQL nélkül. 40 teszt: az algoritmusok (11), az adatvédelmi funkciók (5), a teljes API (16) minden formátumot végigjátszva, valamint 8 adatbázis-specifikus teszt (tranzakció-visszagörgetés, külső kulcs, egyedi megszorítás, kis-nagybetű, ékezetes/utf8mb4 szöveg, és 3 egyidejűségi teszt, ez utóbbiak SQLite-on kihagyva).

**Tesztek – valódi MySQL-en:** `npm run test:mysql`. Ugyanaz a tesztkészlet, de a `.env`-ben megadott MySQL szerveren, egy külön **tesztadatbázisban** (`versenylebonyolito_test`; más név a `TEST_DB_NAME` környezeti változóval adható meg, de szerepelnie kell benne a „test” szónak). Az éles `versenylebonyolito` adatbázishoz a tesztek nem nyúlnak. A tesztadatbázist minden tesztfájl elején a `database/schema.sql` alapján újra létrehozza. Itt az egyidejűségi tesztek is lefutnak: két párhuzamos sorsolás, két párhuzamos eredményrögzítés ugyanarra a mérkőzésre, és párhuzamos regisztráció azonos névvel. Feltétel: futó MySQL 8 szerver, és a `.env`-ben megadott felhasználónak legyen joga adatbázist létrehozni és törölni.

**Teljesítménymérés:** `npm run bench`. Az algoritmusok futási ideje és sorsolási minősége (kieséses ágrajzok, körmérkőzés, svájci párosítás, Monster-DYP). Mérési módszer: `process.hrtime.bigint()`, mérési pontonként 200 bemelegítő és 1000 mért futás; átlag, szórás, medián, minimum, maximum; a véletlen elemeknél 20 rögzített kezdőértékű szimuláció. A szkript kiírja a gép adatait is (processzor, memória, operációs rendszer, Node.js verzió), és mindent elment a `results/benchmark.json` fájlba.
A tesztekhez Node.js 22.5 vagy újabb kell, mert memóriabeli adatbázist használnak, így MySQL nélkül is futnak.

## Adatvédelem (GDPR)

- **Adatkezelési tájékoztató:** `public/adatvedelem.html` (`/adatvedelem.html`). Nyilvános indítás előtt a sárgával jelölt
  részeket (adatkezelő, elérhetőség, tárhelyszolgáltató, hatálybalépés) ki kell tölteni.
- **Általános Szerződési Feltételek:** `public/aszf.html` (`/aszf.html`), szintén kitöltendő részekkel.
- **Regisztráció:** csak az ÁSZF elfogadásával és a tájékoztató megismerésével lehetséges (a szerver is ellenőrzi),
  az elfogadás ideje a `users.privacy_accepted_at` mezőben tárolódik.
- **Fiókbeállítások** (`/fiok.html`): név és e-mail módosítása, jelszócsere, az összes adat letöltése JSON-ban, fióktörlés.
  Törléskor a fiók (felhasználónév, e-mail, jelszó) és a profil törlődik, a versenyeredményeknél a teljes név megmarad.
- **Megjelenő nevek:** a regisztrált játékos nevezésében a teljes neve szerepel, mellette a @felhasználónév (profil-linkkel).
  Névmódosításkor a nevezésekben is frissül a név. Az e-mail cím sehol sem nyilvános.
- **Belépési korlát:** ugyanarról az IP-ről ugyanarra a fiókra 5 hibás jelszó után 15 percig nem lehet belépni (429).
- **Betűtípusok:** az oldal a rendszer saját betűtípusait használja, külső betűtípus (pl. Google Fonts) nem töltődik be.
- **Éles üzemhez:** HTTPS (pl. fordított proxy mögött), erős `APP_SECRET`, EU-s tárhely.
  Ha az alkalmazás proxy mögött fut, a valódi IP-címhez az Expressben be kell állítani a `trust proxy` opciót.

**Meglévő adatbázis frissítése** (ha a `schema.sql` újrafuttatása nélkül szeretnéd megtartani az adatokat):

```sql
USE versenylebonyolito;
ALTER TABLE users ADD COLUMN privacy_accepted_at TIMESTAMP NULL AFTER password;
ALTER TABLE tournament_participants MODIFY display_name VARCHAR(101) NOT NULL;
ALTER TABLE teams MODIFY team_name VARCHAR(210) NULL;
-- a korábban felhasználónévvel nevezett regisztrált játékosoknál a teljes név jelenjen meg
UPDATE tournament_participants p JOIN users u ON u.user_id = p.user_id
   SET p.display_name = CONCAT(u.lastname, ' ', u.firstname);
```

A legegyszerűbb azonban a `database/schema.sql` újrafuttatása (ez törli a régi adatokat), majd az `npm run demo`.

## Mappaszerkezet (háromrétegű architektúra)

```
public/                 Kliensoldal (megjelenítés, Fetch API)
  index.html            Versenyek listája, új verseny létrehozása
  belepes.html          Belépés / regisztráció
  verseny.html          Verseny kezelése (nevezés, sorsolás, eredményrögzítés)
  nezet.html            Publikus, élő nézet (/v/<kód> link)
  profil.html           Játékosprofil, statisztikák
  fiok.html             Fiókbeállítások: adatmódosítás, jelszócsere, adatletöltés, fióktörlés
  adatvedelem.html      Adatkezelési tájékoztató
  aszf.html             Általános Szerződési Feltételek
  css/style.css         Mobilra tervezett stílus (egykezes használat)
  js/common.js          API-hívások, belépés, közös felületi elemek
  js/render.js          Ágrajz, fordulók, tabellák megjelenítése
  js/tournamentForm.js  Verseny létrehozó/szerkesztő űrlap
  js/register.js        Előnevezési űrlap (fiók nélkül is)
routes/api.js           REST API végpontok
middleware/auth.js      Jogosultság-ellenőrzés (token)
services/               Üzleti logika
  engine.js             Sorsolás, eredményrögzítés, továbbjutás, fázisváltás
  tournamentService.js  Versenyek és nevezések kezelése
  stateService.js       Állás, végeredmény, profilstatisztika
  authService.js        Regisztráció, belépés
algorithms/             Lebonyolítási algoritmusok (tiszta függvények, külön tesztelhetők)
  roundRobin.js         Körmérkőzés – kör-módszer (circle method)
  bracket.js            SKO és DKO ágrajz (bináris fák, erőnyerők, kiemelési sorrend)
  matchFlow.js          Meccsek sorszámozása, ki honnan érkezik / hova jut tovább
  swiss.js              Svájci párosítás visszalépéses kereséssel
  monsterDyp.js         Monster-DYP párosítás (partner- és ellenfél-ismétlés minimalizálása)
  groups.js             Csoportbeosztás (kígyó) és keresztbe sorsolás
  standings.js          Tabella, holtverseny-feloldás, kieséses helyezések
  draw.js               Fisher–Yates keverés, kiemelés szerinti sorrend
db.js                   Adatbázis-réteg (kapcsolatkészlet, tranzakciók)
realtime.js             Valós idejű frissítés (Server-Sent Events)
config.js               Beállítások a .env fájlból
database/schema.sql     Adatbázis-séma
scripts/demo.js         Bemutató adatok
tests/                  Automatikus tesztek
```

## Funkciók a követelmények szerint

| Követelmény | Megvalósítás |
|---|---|
| Regisztráció, belépés | Jelszó scrypt hash-sel (véletlen sóval), aláírt token (HMAC-SHA256) |
| Játékosprofilok | Versenyek, meccsek, győzelem/döntetlen/vereség, győzelmi arány, helyezések, dobogók |
| Versenyek létrehozása | Név, formátum, sportág, dátum, leírás, formátumfüggő beállítások |
| Online előregisztráció | A publikus linken bárki nevezhet, regisztráció nélkül is; fiókkal nevezve a profilba is bekerül. A szervező lezárhatja, és helyszínen is felvehet nevezést |
| Sorsolás | Véletlen (Fisher–Yates) vagy kiemelés alapú; kiemeltek külön ágra, ők kapják az erőnyerőket |
| Ágrajz megjelenítése | Sorszámozott meccsek; az üres helyeken látszik, honnan érkezik a csapat („3. meccs győztese/vesztese”), és hova jut tovább a győztes és a vesztes |
| Ágrajz-vonalak | A fő ágban és a vigaszágban is vonalak kötik össze a meccseket; a vigaszág ugyanolyan fa-elrendezésű, mint a fő ág |
| Fejléc | Jobb felső sarokban monogramos profilkör és felhasználónév; lenyíló menü: Profilom, Fiókbeállítások, Adatkezelés, Kilépés |
| Ágrajz- és csoportgenerálás | SKO, DKO, körmérkőzés (1-2 kör), svájci, Monster-DYP, csoportkör + rájátszás |
| Pontozás testreszabása | Nyert szettek száma, győzelem/döntetlen/vereség pontértéke, döntetlen engedélyezése |
| Eredményrögzítés | Mobilbarát lap nagy +/− gombokkal; javítás is lehetséges, amíg a következő meccs nem zajlott le |
| Automatikus továbbjutás | Győztes és vesztes átirányítása, erőnyerők, DKO újrajátszott döntő, lezárás, helyezések |
| Publikus link | `/v/<kód>`, bejelentkezés nélkül; SSE-vel élőben frissül |
| Adatvédelem | Tájékoztató és kötelező elfogadás, adatmódosítás, adatexport, fióktörlés anonimizálással, rejtett valódi név |
| Biztonság | Belépési korlát, paraméterezett SQL, jogosultság-ellenőrzés a backendben, HTML-escape (XSS ellen), tranzakciók |

