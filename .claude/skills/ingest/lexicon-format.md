# Formát

Vstup: `list.md` (slovo — ruský význam). Sekcie: noun / verb / adj. Jeden riadok = jedno slovo, v rovnakom poradí, stĺpce oddelené znakom `|`, bez medzier okolo `|`, bez hlavičky. Prázdny stĺpec = tvar neexistuje alebo sa reálne nepoužíva.

**noun** (16 stĺpcov): `slovo|rod|životnosť|vzor|nom.sg|gen.sg|dat.sg|aku.sg|lok.sg|ins.sg|nom.pl|gen.pl|dat.pl|aku.pl|lok.pl|ins.pl`
- rod: m / f / n; životnosť: `a` iba pre mužské osoby a zvieratá, inak prázdne
- vzor: chlap, hrdina, dub, stroj, kuli, žena, ulica, dlaň, kosť, gazdiná, mesto, srdce, vysvedčenie, dievča, cudzí (= skloňuje sa ako prídavné meno), výnimka
- vlastné mená štátov a miest: iba singulár, plurál prázdny; podobne slová, ktoré plurál nemajú
- ak existujú dva správne tvary, napíš na prvé miesto bežnejší a druhý za lomku: `pánovi/pánu`

**verb** (17 stĺpcov): `slovo|vid|vzor|inf|pres.1sg|pres.2sg|pres.3sg|pres.1pl|pres.2pl|pres.3pl|past.m.sg|past.f.sg|past.n.sg|past.pl|imp.2sg|imp.1pl|imp.2pl`
- vid: ipf / pf. Pri dokonavých slovesách sú tvary pres.* tvary budúceho významu (kúpim), uveď ich
- vzor: volať (-ám/-am), hovoriť (-ím/-im, 3pl -ia), študovať (-ujem), rozumieť (-iem, 3pl -ejú), inak výnimka
- bez „sa“

**adj** (7 stĺpcov): `slovo|vzor|nom.sg.m|nom.sg.f|nom.sg.n|nom.pl.ma|nom.pl.f`
- vzor: pekný (tvrdé) / cudzí (mäkké); nom.pl.ma = mužské osoby (pekní), nom.pl.f = ostatné (pekné)
- pozor na rytmický zákon (krátka koncovka po dlhej slabike)

**forms.txt** (nové tvary slov, ktoré už v databáze sú, napríklad ďalšie pády prídavných mien): `slovo|kľúč=tvar,kľúč=tvar`. Kľúče: `aku.sg.ma`, `aku.sg.mi`, `aku.sg.f`, `gen.sg.m`, `lok.sg.f`… (ma = životné, mi = neživotné).
