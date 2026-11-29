# Tudásbázis (magyar) – feltöltendő fájlok

A projektmenedzser ezt a nyolc fájlt változtatás nélkül tölti fel a magyar „Nora” ügynök
ElevenLabs-tudásbázisába (`emotive` szcenárió, `hu` nyelv). Ugyanezek a fájlok a háttérrendszer
mérvadó forrásai (`knowledge/emotive/`, betöltés a `lib/knowledge.ts`-en keresztül) – a két
helynek tartalmilag egyeznie kell, ezért nem másolat, hanem ugyanaz a fájltartalom.

| Fájl | Dokumentumazonosító | Cím |
| --- | --- | --- |
| `knowledge/emotive/EM-01.hu.md` | `EM-01` | Kik vagyunk, és mi ez a demó |
| `knowledge/emotive/EM-02.hu.md` | `EM-02` | Időpontok: a demórendelő szabályai |
| `knowledge/emotive/EM-03.hu.md` | `EM-03` | Ügyek: várólista, visszahívás, ügyszám |
| `knowledge/emotive/EM-04.hu.md` | `EM-04` | Beszélgetési alapelvek: megfelelő és nem megfelelő megfogalmazások |
| `knowledge/emotive/EM-05.hu.md` | `EM-05` | Tempó, ismétlés, szünetek, megszakítások |
| `knowledge/emotive/EM-06.hu.md` | `EM-06` | Egészségügyi témák, akut panaszok, vészhelyzet |
| `knowledge/emotive/EM-07.hu.md` | `EM-07` | Valódi adatok, valódi kérések, a demón kívüli témák |
| `knowledge/emotive/EM-08.hu.md` | `EM-08` | Átláthatóság: MI, beszédmód, nincs felismerés, nincs felvétel |

Megjegyzések:
- A YAML-fejléc a fájl része, és feltölthető vele együtt. A `tags` szándékosan ugyanaz, mint a
  német változatban (mint minden más `*.hu.md` cikknél).
- Nincs `emotive_search_knowledge` eszköz; a cikkeket kizárólag az ügynök ElevenLabs-tudásbázisán
  keresztül használjuk. A háttérrendszer a konzisztencia-ellenőrzéshez és a
  `searchKnowledge("emotive", …)` híváshoz tölti be őket (a munkamenet nyelve szerint szűrve).
- Német változat: `agents/emotive/knowledge.md`, angol változat: `agents/emotive/knowledge.en.md`.
