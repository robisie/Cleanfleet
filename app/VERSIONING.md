# Numeracja CleanFleet

## v1.56.47 — paczka faktur z niezapłaconych prań

Administrator może przygotować faktury z aktualnie widocznej listy „Niezapłacone”. Serwer sprawdza istniejące faktury i rezerwacje szkiców po identyfikatorach prań, odczytuje spółki z kart pojazdów i zapisuje wybór oraz postęp na koncie. Spółki można pominąć, a pozycje zaznaczyć osobno. Brak przypisanej lub aktywnej spółki jest oznaczony na liście i prowadzi do edycji pojazdu. BILL obsługuje gotową paczkę bez wracania między aplikacjami: osobny szkic i potwierdzenie wystawienia dla każdej spółki. Kwoty, usługi dodatkowe, waluta, płatność i przypisania są sprawdzane ponownie w transakcji; wystawienie nie oznacza zapłaty. Przygotowanie może obejmować różne miesiące i wykonawców; dotychczasowe miesięczne fakturowanie zachowuje swoje reguły.

Walidacja: `node --experimental-vm-modules --test tests/bill-*.test.mjs` (193 testy), w tym przegląd i wznowienie w DOM, kolejka BILL oraz izolowany PostgreSQL z prawdziwymi funkcjami tworzenia i wystawiania. Instalacja bazy: `supabase/bill-fleet-batch.sql`; backend: `cleanfleet-bill` z `fleet-batch.js`.


Osobne narzędzie Moje płatności `/app/priv/index.html` v1.0.0: kafelek administratora, osobny PIN, zaszyfrowana lista i historia, import tekstowych PDF-ów z podglądem, edycja i miesięczna kontrola. Wersja całej aplikacji: `v1.54.0`.

Ustalony schemat: `vMAJOR.FEATURE.FIX`.

- `MAJOR` oznacza główną generację aplikacji.
- `FEATURE` oznacza moduł aplikacji; nowa funkcjonalność w istniejącym module nie zmienia tego numeru.
- `FIX` rośnie o 1 przy każdej kolejnej zmianie w module: nowej funkcji, poprawce lub zmianie wyglądu.

Po przeglądzie zmian z 21–29 września 2026 oznaczenie aplikacji skorygowano z `v1.30.135` na `v1.48.5`. To nowy punkt odniesienia; historyczne nazwy commitów i oznaczenia wydań zachowują oryginalną postać. Poprawka backupu to `v1.48.6`. Eksport jednego backupu wszystkich danych aplikacji bez zdjęć to nowa funkcja `v1.49.0`. Poprawki eksportu: `v1.49.1` (widoczne błędy), `v1.49.2` (połączenie przycisku z modułem administratora), `v1.49.3` (biblioteka ZIP w aplikacji). Przywracanie wybranego zakresu z jednego backupu to nowa funkcja `v1.50.0`. Przeniesienie opcji kopii z menu do kafelka administratora to `v1.50.1`.

Przy publikacji aktualizuj wspólnie widoczny numer i wartość `app_version` w `app/index.html`, oznaczenie w `app/sw.js` oraz parametr rejestracji `sw.js`. Parametry `?v=` i numery w nazwach plików modułów są kluczami odświeżania lub historią tych plików; zmieniaj je, gdy zmienia się ich zawartość. Nie zastępuj globalnie starych numerów w HTML, ponieważ mogą oznaczać historyczny moment uruchomienia funkcji.

Etap 1 modułu Dokumenty księgowe w panelu administratora — kafelek, widok miesiąca i podgląd wybranych plików — `v1.51.0`.

Poprawka widoczności kafelka Dokumenty księgowe przez użycie udostępnionego mechanizmu uprawnień administratora — `v1.51.1`.

Etap 2 modułu Dokumenty księgowe — eksport faktur zakupowych i sprzedażowych z KSeF do osobnych archiwów XML/ZIP — `v1.52.0`.

Zapamiętanie tokenu KSeF: przycisk Zapisz, maskowanie pola i zaszyfrowany zapis dla administratora — `v1.52.1`.

Etap 3 Dokumentów księgowych — konwersja pełnych eksportów CSV mBanku do MT940, kontrola sald i pobieranie plików STA — `v1.53.0`.

Rozszerzenie eksportu MT940 zmienione na TXT zgodnie z wymaganiem księgowej — `v1.53.1`.

## Uzgodnienie numeracji Dokumentów księgowych — 2 października 2026

Moduł ma stały numer `1.51`. Każda kolejna zmiana zwiększa ostatnią liczbę o 1. Nie kodujemy numerów funkcji ani ich poprawek w ostatnim segmencie.

- `v1.51.0`: początkowy widok modułu.
- `v1.51.1`: integracja KSeF.
- `v1.51.2`: zapamiętanie tokenu.
- `v1.51.3`: konwersja CSV mBanku do MT940.
- `v1.51.4`: rozszerzenie MT940 `.txt`.
- `v1.51.5`: wybór wielu PDF-ów z mOrganizera.

Starsze oznaczenia `1.52.*` i `1.53.*` powyżej oraz w historii Git są historycznymi etykietami sprzed uzgodnienia. Bieżące oznaczenie modułu Dokumenty księgowe: `v1.51.17`. Kolejna zmiana tego modułu: `v1.51.18`. Bieżące oznaczenie całej aplikacji: `v1.52.11`.

Poczta o2 — połączenie IMAP na bieżącą sesję, wybór załączników banku i ZIP — `v1.51.6`.

Zaszyfrowany trwały zapis danych poczty, przycisk Zapisz, maskowanie i wymiana hasła — `v1.51.7`.

Kafelek Dokumenty księgowe bezpośrednio w rendererze administratora (także iPhone); aktualne pliki modułu przez Service Worker — `v1.51.8`.

Czytnik kartek z praniami — odczyt zdjęcia, tabela zatwierdzenia, czas 1:30 / 1,5, wykonane i nieopłacone, zapis transakcyjny — `v1.52.0`.

Naprawa otwierania Dokumentów księgowych — zamknięcie modułu poczty przed zamontowaniem formularza nie przerywa inicjalizacji obsługi kafelka — `v1.51.9`.


Czytnik kartek — GPT‑5.4, szczegółowy obraz, kontrola rejestracji i dat z całej kartki oraz przypisanie dat grup — `v1.52.1`.

Dokumenty księgowe v1.51.10 (aplikacja v1.52.2): standardowy LOGIN przez TLS dla o2, rozróżnienie odrzucenia logowania, błędów DNS/połączenia i otwarcia folderu. Logowanie wyłącznie kodów błędów bez danych skrzynki i hasła. Sprawdzono TLS i powitanie IMAP bez logowania do rzeczywistej skrzynki.

Dokumenty księgowe v1.51.11 (aplikacja v1.52.3): filtr maili kontakt@mbank.pl i tytułu „mBank - elektroniczne zestawienie operacji za *”, kontrolowany przy wyszukiwaniu i pobieraniu pojedynczego załącznika.


Czytnik kartek — analiza asynchroniczna, krótkie sprawdzanie statusu i wznowienie tego samego wyniku po przerwaniu połączenia — `v1.52.4`.

Dokumenty księgowe v1.51.12 (aplikacja v1.52.5): wybór folderu z listy IMAP o2; rozwiązywanie pełnej ścieżki folderu i Unicode, pomijanie kontenerów bez możliwości wyboru. Lista folderów pobierana po logowaniu bez otwierania folderu i bez zapisu hasła.


Czytnik kartek — przycisk OCR obok wyszukiwarki w panelu administratora, niewidoczny w widokach firm i dla pracowników — `v1.52.6`.


Dokumenty księgowe v1.51.13 (aplikacja v1.52.7): jeden przycisk pobiera świeże faktury KSeF i wszystkie bankowe załączniki z wybranego zakresu poczty, konwertuje wgrane CSV do MT940 TXT i dołącza wszystkie PDF-y mOrganizera. ZIP zawiera folder miesiąca, zakupy/KSEF, sprzedaż, wyciągi i pusty raport kasowy. Kontrola kompletności, kolizji nazw i anulowania; błąd któregokolwiek źródła blokuje niepełny ZIP.

Dokumenty księgowe v1.51.14 (aplikacja v1.52.8): zwijane dane logowania poczty; przycisk Pobierz całą paczkę na dole pakuje przygotowane faktury KSeF, MT940, PDF-y i wyłącznie zaznaczone wyniki poczty. Bez ponownego eksportu, konwersji i wyszukiwania. Źródła można pominąć; wybrane CSV wymagają wcześniejszej konwersji. Pobieranie dokumentów oddzielnie pozostaje dostępne.

Dokumenty księgowe v1.51.15 (aplikacja v1.52.9): zakupy i sprzedaż KSeF w PDF, generowane lokalnie z XML przez przypięty renderer CIRFMF 1.1.40; QR z oryginalnego SHA-256, NIP-u i daty wystawienia. Osobne ZIP-y i wspólna paczka zawierają wyłącznie PDF-y KSeF. Sprawdzenie kompletności, formatu i anulowania; błąd konwersji blokuje eksport. Wizualna weryfikacja zwykłej faktury, korekty i faktury z 70 pozycjami; polskie znaki, sumy, wielostronicowe tabele.

Dokumenty księgowe v1.51.16 (aplikacja v1.52.10): kontrola płatności przed ZIP. Metadane zakupów zachowane w pamięci z XML KSeF; porównanie ujemnych operacji CSV według dokładnej kwoty, waluty, numeru faktury, rachunku i nazwy sprzedawcy. Dopasowania, przypadki niepewne, wydatki do sprawdzenia i pozostałe operacje; platformy/operatorzy, korekty, raty, duplikaty i inne waluty wymagają oceny. Ograniczenie do bieżącego miesiąca i przygotowanych źródeł ujawnione w raporcie. Osobne zatwierdzenie ZIP, unieważnienie kontroli po zmianie źródeł.

Dokumenty księgowe v1.51.17 (aplikacja v1.52.11): czytelna responsywna lista kontroli z datą, odbiorcą, kwotą i statusem; rozwijane szczegóły, filtry i wyszukiwanie. Zaznaczanie widocznych pozycji i akcje zbiorcze: do uzupełnienia, dokument poza KSeF, nie wymaga faktury, sprawdzone, cofnięcie oznaczenia. Decyzje zachowane w bieżącej kontroli, również po ponownym pokazaniu i pobraniu ZIP; zmiana źródeł lub miesiąca je unieważnia. Oznaczenia nie zmieniają dokumentów w paczce. Przelewy własne bez dopasowania trafiają do pozostałych operacji.

Dokumenty księgowe v1.51.18 (aplikacja v1.52.12): wiele faktur PDF dołączanych do płatności w kontroli. PDF-y spoza KSeF trafiają bezpośrednio do faktury zakupowe, KSeF pozostaje w podfolderze KSEF. Walidacja PDF, limity, deduplikacja według zawartości, filtr załączonych dokumentów i usuwanie. Pliki zachowane przy zmianach źródeł w obrębie miesiąca; usuwane po zmianie miesiąca, wylogowaniu lub opuszczeniu strony.

Dokumenty księgowe v1.51.19 (aplikacja v1.52.13): trwała historia metadanych zakupów KSeF na koncie administratora, osobno dla NIP-u i środowiska. Kompletne miesięczne migawki, także puste, aktualizowane przy eksporcie; ponowienie błędnego zapisu. Kontrola płatności uwzględnia miesiąc bieżący i trzy poprzednie, ujawnia brak historii i miesiąc faktury, umożliwia ręczny wybór dopasowania. Starsze dokumenty nie trafiają ponownie do ZIP. RLS ogranicza zapis i odczyt do właściciela z rolą administratora.

Moje płatności v1.0.1 (aplikacja v1.54.1): odczyt zabezpieczonych PDF-ów po podaniu hasła, ponowienie błędnego hasła i anulowanie; bez zapisu hasła.

Moje płatności v1.0.2 (aplikacja v1.54.2): czytelna lista odczytu bez edytowania transakcji, wybór stałych pozycji ptaszkami, pola dat i miesięcy węższe o 32 px; parser łączy datę księgowania i opisy z operacją, rozdziela kwotę od salda, pokazuje nierozpoznane operacje i blokuje błędne potwierdzenie kompletności.

Moje płatności v1.0.3 / CleanFleet v1.54.3: pierwszy odczyt pokazuje tylko unikalnych kontrahentów z aktywnymi checkboxami; zapis i kolejne importy dotyczą wyłącznie kontrolowanej listy. Naprawa odczytu kwot i dat księgowania potwierdzona na rzeczywistym wyciągu mBanku.

Moje płatności v1.0.4 / CleanFleet v1.54.4: opis przelewu BLIK zaczynający się od „PRZELEW ŚRODKÓW” nie tworzy osobnej operacji bez kwoty. Rozpoznawanie dat księgowania oparte na nagłówkach typów operacji. Zweryfikowano marcowy i sierpniowy wyciąg mBanku.

Moje płatności v1.0.5 / CleanFleet v1.54.5: po „Zapisz i zaczytaj z wyciągu” otwiera się jawny krok z polem wyboru PDF. Usunięto wywołanie systemowego wyboru pliku po asynchronicznym zapisie, które może blokować Safari na iPadzie.

Moje płatności v1.0.6 / CleanFleet v1.54.6: podobni kontrahenci przy dodawaniu nowych pozycji, jawny wybór scalenia z istniejącą pozycją lub utworzenia osobnej; zapamiętywanie wariantów nazwy i zachowanie historii oraz ustawień.

Moje płatności v1.0.7 / CleanFleet v1.54.7: każda pozycja pokazuje wydatki za wybrany rok oraz całą zapisaną historię, według dat płatności, w walucie pozycji.

Moje płatności v1.0.8 / CleanFleet v1.54.8: ręczne „Scal pozycje”, lista z checkboxami i wybór zachowanej nazwy/ustawień. Zachowanie historii, wariantów odbiorcy, ręcznych przypisań i zakresu kontroli; waluta oraz sposób przypisania miesiąca i filtr tytułu muszą być zgodne.

Moje płatności v1.0.9 / CleanFleet v1.54.9: nad obserwowaną listą bieżący miesiąc z nazwami pozycji i datami ich terminów, uporządkowany chronologicznie. Uwzględnia zakres kontroli, przesunięcie miesiąca i ostatni dzień krótszych miesięcy.

Moje płatności v1.0.10 / CleanFleet v1.54.10: kliknięcie kafelka bieżącego miesiąca przewija do odpowiedniej obserwowanej pozycji, z widocznym obramowaniem, odstępem od górnego komunikatu i obsługą ograniczenia animacji.

Moje płatności v1.0.11 / CleanFleet v1.54.11: pola formularzy mają 16 px, bez automatycznego powiększania przy fokusie na iOS; odstępy safe-area głównego ekranu, logowania, komunikatu i dialogów; po odblokowaniu zamknięcie klawiatury i powrót na początek strony. Bardziej zwarty pasek przycisków i statystyki telefonu.

CleanFleet v1.54.12: pełnoekranowy loader startowy wykorzystujący aktualne logo aplikacji; animowany puls i refleks, komunikaty rzeczywistych etapów uruchamiania, obsługa safe-area na iPhone/iPad, informacja o dłuższym ładowaniu po 9 s i przycisk „Spróbuj ponownie”. Loader znika po załadowaniu danych albo przed ekranem logowania; przy błędzie pozostaje z czytelnym komunikatem i możliwością ponowienia.

CleanFleet v1.54.13: automatyczne uzupełnianie płatności w module Przypomnienia z faktur PDF otrzymanych na zapisaną skrzynkę o2. Reguła przypomnienia wybiera folder i filtry nadawcy/tematu/nazwy załącznika oraz liczbę dni wcześniejszego sprawdzania. Serwerowy skaner pobiera z PDF numer faktury, kwotę do zapłaty i termin; przy wysokiej pewności aktualizuje przypomnienie, a wynik niepewny oznacza do sprawdzenia. Cykliczne przypomnienie dziedziczy regułę poczty, ale nie poprzednią kwotę ani numer faktury. PDF nie jest zapisywany w bazie.

CleanFleet v1.54.15: poprawione dopasowanie faktur w przypomnieniach do miesiąca. Skaner bierze wiadomości tylko z miesiąca danego przypomnienia, sprawdza również miesiąc odczytany z samej faktury i wybiera najnowszy zgodny dokument. Ustawienia automatycznego pobierania są propagowane na przyszłe wystąpienia cykliczne, z zachowaniem własnej kotwicy miesiąca dla każdego terminu. Błędnie dopasowane przypomnienie „Kasia księgowa” przywrócono do bazowego terminu październikowego i ustawiono do ponownego skanowania.

CleanFleet v1.54.17: zarządzanie aktywną flotą bez kasowania historii. Pojazd może być oznaczony jako poza flotą i nadal pozostaje dostępny w głównej wyszukiwarce oraz historii z czytelną informacją o statusie. Lista wszystkich samochodów pokazuje tylko aktywną flotę i otrzymała wyszukiwarkę wielu tablic, zaznaczanie pojazdów oraz operacje zbiorcze: wspólna edycja danych, Dodaj do floty i Usuń z floty z potwierdzeniem. Ponowne dodanie reaktywuje istniejący rekord zamiast tworzyć duplikat; nieznane tablice mogą być dodane zbiorczo jako nowe pojazdy.

CleanFleet v1.54.18: dopracowany widok „Lista wszystkich samochodów”. Kolumna typu pojazdu jest węższa, a pasek operacji zbiorczych (Edytuj dane / Dodaj do floty / Usuń z floty) pozostaje całkowicie ukryty przy braku zaznaczenia i pojawia się dopiero po wybraniu co najmniej jednego pojazdu. Bez zaznaczenia widoczna pozostaje wyłącznie wyszukiwarka i przycisk „Szukaj”.

CleanFleet v1.54.19: poprawiony układ tabeli w „Lista wszystkich samochodów”. Kolumna typu pojazdu ma stałą kompaktową szerokość, a odzyskane miejsce przechodzi głównie na kolumnę tablicy. Przy braku zaznaczonych pojazdów akcje zbiorcze pozostają ukryte — widoczna jest tylko wyszukiwarka i przycisk „Szukaj”.

CleanFleet v1.54.20: tabela „Lista wszystkich samochodów” rozdziela tablicę rejestracyjną od przycisków Historia / Edytuj pojazd. Szerokość kolumn Typ, Tablica i Akcje jest wyliczana po renderowaniu na podstawie najszerszej faktycznej zawartości i ustawiana na 110% tej szerokości; pozostałe kolumny zachowują dotychczasowe zachowanie. Akcje zbiorcze pozostają ukryte do momentu zaznaczenia pojazdu.

CleanFleet v1.54.21: szerokość kolumn Typ, Tablica i Akcje w „Lista wszystkich samochodów” jest liczona jako najszersza rzeczywista zawartość danej kolumny + 15 px, bez przelicznika procentowego. Pozostałe kolumny zachowują dotychczasową szerokość.

CleanFleet v1.54.22: naprawa powrotu z pełnoekranowej prognozy pogody. Przycisk „← CleanFleet” nie korzysta już z history.back(), które na iPadOS/Safari potrafiło przywrócić aplikację z BFCache z widocznym loaderem bez ponownego startu. Powrót prowadzi bezpośrednio do /app/, a aplikacja ma dodatkowe zabezpieczenie pageshow dla powrotów z pamięci przeglądarki.

CleanFleet v1.54.28: loader startowy pokazuje aktualnie ładowaną wersję aplikacji pod komunikatem stanu. Numer jest zgodny z wersją widoczną w nagłówku aplikacji; po uruchomieniu loader dodatkowo synchronizuje ten tekst z elementem wersji aplikacji.

CleanFleet v1.55.0: moduł administratora Dojazdy — potwierdzane adresy (Photon), punkty pośrednie z kolejnością, drogowa odległość OSRM/FOSSGIS, spalanie i cena paliwa, koszt paliwa i powrót przez te same punkty. Usługi publiczne z limitem zapytań, obsługą błędów i timeoutem. Bez zmian w bazie danych.

CleanFleet v1.55.1: naprawa otwierania kafelka Dojazdy — kontrola uprawnień przez udostępniony cfBackupBridge.isAdmin zamiast prywatnej funkcji w głównym IIFE.

CleanFleet v1.55.2: pełna prognoza pogody otwierana w oknie wewnątrz aplikacji. Powrót zamyka okno bez nawigacji i przeładowania głównego widoku, z zachowaniem jego stanu. Escape działa również wewnątrz prognozy; wiadomości zamknięcia są weryfikowane według origin i okna nadawcy.

CleanFleet v1.55.3: przywrócenie fokusu po zamknięciu pełnej prognozy używa preventScroll, aby nie przewijać wcześniejszego ekranu do przycisku pogody. Przycisk Powrót pozostaje w jednej linii na telefonie.

CleanFleet v1.55.4: Dojazdy — wybór benzyny Pb95 lub diesla ON, bieżące ogólnopolskie średnie detaliczne AutoCentrum.pl z datą sprawdzenia, przycisk Użyj tej ceny i odświeżanie. Własna cena nie jest automatycznie nadpisywana. Notowanie aktualizowane codziennie przez GitHub Actions, z kontrolą daty i odrzucaniem nieaktualnych danych.

CleanFleet v1.55.5 / Moje płatności v1.0.12: Gotówka — stały formularz kwoty, opisu i wpływu/wydatku, saldo całej listy i usuwanie przez X. Wpisy zapisane we wspólnym zaszyfrowanym sejfie płatności; starsze sejfy startują z pustą listą gotówki. Zapis, zmiana PIN i kopie zachowują listę.

CleanFleet v1.55.6 / Moje finanse v1.1.0: jeden kafelek administratora i cztery zakładki — Moje zarobki, Moje płatności, Dojazdy, Gotówka. Wspólne odblokowanie dotychczasowym hasłem płatności i automatyczna blokada całego okna. Historia zarobków i szyfrowany sejf płatności/gotówki zachowane; kalkulator osadzony bez dodatkowego okna. Przełączanie nie przeładowuje aplikacji.

CleanFleet v1.55.7: biblioteki potrzebne do startu pochodzą z lokalnych plików aplikacji; ekran startowy wykrywa brak uruchomienia kodu i limituje sprawdzanie sesji. Poprawka dla przeglądarek Androida z zawodnym dostępem do CDN.

CleanFleet v1.55.8: zapisane reguły zarobków i lista kontrahentów wczytują się niezależnie od przeliczenia historii EUR oraz powiązanych wpisów prania. Przy błędzie historii pozostają dostępne reguły i podpowiedzi, z możliwością ponowienia odczytu. Akcje reguł/dodawania czekają na odczyt danych zamiast otwierać pustą listę.

CleanFleet v1.55.10: aparat zapisuje każde ujęcie lokalnie od razu, bez zamykania serii; w razie błędu ujęcie trafia do ręcznego zapisu. Miniaturki mają biały X zamiast ikony kosza.

CleanFleet v1.55.11: niezależna orientacja podglądu i pionowego interfejsu aparatu, obsługa opóźnionego obrotu Safari i usunięcie starej rejestracji SW z modułu aparatu. ZIP zapisany lokalnie jako odpowiedź attachment, pobieranie pliku na iOS zamiast kopiowania do systemowego share sheet; odtworzenie gotowej paczki po restarcie PWA i czyszczenie zdjęć wyłącznie po osobnym potwierdzeniu użytkownika.

CleanFleet v1.55.12: po nagraniu restartu przy 81 pozycjach eksport ZIP nie buduje już całego archiwum w pamięci ani w Cache API. Zachowuje tylko listę identyfikatorów i nazw. Service Worker tworzy ZIP STORE z deskryptorami podczas pobierania, odczytując jedno zdjęcie naraz i emitując bloki 64 KB. Zachowuje jakość, strukturę folderów, bezstratną normalizację MPO i osobne potwierdzenie czyszczenia zdjęć.

CleanFleet v1.55.13: widoczny postęp MB/procent podczas strumieniowego tworzenia ZIP-a do pliku na urządzeniu (OPFS), przycisk Anuluj, błędy braku miejsca i ponowienie. Gotowy plik otwierany w osobnym oknie zamiast zastępować główny ekran PWA podglądem ZIP. Odzyskanie ukończonego pliku bez ponownego tworzenia, usunięcie pliku tymczasowego przy czyszczeniu zdjęć. CRC obliczane z tablicy dla szybszego eksportu dużych paczek.

CleanFleet v1.55.14: na telefonie długa treść wpisu nie narzuca szerokości lewej kolumny i nie ściska kwoty ani oznaczeń pojazdu. Lewa część flex-basis 0, prawa bez flex-shrink i z limitem 40% szerokości, zawijanie opisów oraz długich etykiet. Zmiana ograniczona do aktywnych wpisów poniżej 640 px.

CleanFleet v1.55.19: zbiorcze oznaczanie zaznaczonych wpisów jako wykonane w istniejącym oknie zakończenia prania; wspólna data, wykonawca, usługi i kwota za auto. Łączny czas od–do lub wpisany ręcznie (1:30 / 1,5) dzielony równo przez liczbę aut. Czas opcjonalny również przy pojedynczym zakończeniu; zapis bez czasu uwzględnia wykonanie i dotychczasowe zarobki Michała. Transakcyjny zapis, kontrola uprawnień, waluty i równoległego wykonania.

CleanFleet v1.55.20 / Moje finanse v1.2.0: Wpływy na konto w zakładce płatności — suma miesięczna i roczna, średnia z pełnych zakończonych miesięcy (także zerowych), osobne waluty, szczegóły przelewów i trwałe wyłączenia z podsumowania. Dodatnie operacje PDF zapisywane w dotychczasowym szyfrowanym sejfie; ponowny import starszych plików uzupełnia wpływy bez duplikowania historii. Starsza kompletność nie potwierdza danych wpływów bez ponownego odczytu.

CleanFleet v1.55.21 / Moje finanse v1.2.1: problem z datą lub odczytem jednego PDF nie blokuje zapisu całej paczki. Podgląd wskazuje konkretną operację poza zakresem lub błąd kwoty; checkbox kompletności jest wtedy niedostępny. Rozpoznane operacje zapisują się jako niepełny wyciąg, bez fałszywego potwierdzenia miesiąca, także przy wcześniejszym oznaczeniu jako pełny.

CleanFleet v1.56.0 / Robisię Pack v1.0.0: osobny panel administratora pod /pack/ z kafelkami CleanFleet, Robisię i Bill oraz przeniesionymi modułami Moje finanse, ZUS i podatki, Dokumenty księgowe i Statystyki WWW. CleanFleet zachowuje swój panel, pogodę, kalendarz, firmy i pracowników. Weryfikacja administratora w panelu i każdym module; dotychczasowe dane, szyfrowanie i hasło finansów, RPC oraz uprawnienia zachowane.

CleanFleet v1.56.1 / Robisię Pack v1.1.0: jeden stały pasek nawigacji, mniejsze przeciągane kafelki z układem per konto i urządzenie, aplikacje we wspólnym widoku z przyciskiem Wstecz do panelu. Finanse otwierane przez konto administratora bez dodatkowego PIN; jednorazowa konwersja sejfu zachowuje dane i rewizje, stare kopie nadal obsługiwane.

CleanFleet v1.56.2 / Robisię Pack v1.1.1: przeciąganie dotykiem na iPadzie przez Touch Events i przytrzymanie kafelka. Oryginalny element nie zmienia miejsca w DOM podczas gestu; ruchomy podgląd i znacznik celu, zapis po puszczeniu palca. Obsługa ruchu na dokumencie, anulowania, blokady kliknięcia po przeciągnięciu i zwykłego przewijania przed przytrzymaniem.

CleanFleet v1.56.3: PDF z Podsumowania miesiąca zawiera dane z podglądu: miesiąc, wykonawcę, wybrane typy, kafelki liczby prań i typów, wartość, do zapłaty oraz tabelę Typ / Tablica / Data prania / Kwota / Rozliczone i sumy pod tabelą. Układ pionowy A4; bez wykresów i rozszerzonych danych źródłowych. Pozostałe generatory raportów bez zmian.

CleanFleet v1.56.4: kafelki typów w PDF podsumowania miesiąca liczone wyłącznie z wpisów po aktywnych filtrach; wybrany BUS nie dodaje kafelka SOLÓWKA. Widok ekranowy i pozostałe raporty bez zmian.

CleanFleet v1.56.5: przedawnienie zleconych wpisów bez ustalonego terminu po 48 godzinach od utworzenia zamiast 7 dni. Aktualizacja reguły w aplikacji, triggerze i zadaniu cron; wcześniejsze znaczniki przedawnienia zachowane w historii.

CleanFleet v1.56.6: zaznaczanie przedawnionych wpisów w kategorii Termin upłynął, w tym kopiowanie kilku tablic. Checkbox i zachowanie zaznaczenia takie jak dla pozostałych nieopłaconych wpisów; reguły przedawnienia i ukrywanie na głównej tablicy bez zmian.

CleanFleet v1.56.7 / Bill 1.0.11: wystawianie faktury z wybranych aut w generatorze załącznika. Jedna pozycja z edytowanym opisem i sumą z bazy; spółka rozliczeniowa uzupełnia nabywcę i walutę. Szkic w Bill z rezerwacją aut, atomowe wystawienie i powiązanie rozliczenia CleanFleet, osobna wysyłka do KSeF. Trwały wykaz aut i wspólny podgląd/pobieranie PDF w obu aplikacjach; załącznik pozostaje poza KSeF.

CleanFleet v1.56.8: wybór pojazdów i przejście do Bill niezależne od bibliotek PDF; widoczny postęp i błędy, komunikaty ponad modalami. Wielowierszowa nazwa pozycji na fakturze, osobna lista podpowiedzi i czytelny opis na telefonie.

CleanFleet v1.56.9: jawna opcja uwzględniania wpisów bez przypisanej spółki w fakturze Bill. Tylko ten sam miesiąc, wykonawca, firma i waluta; inne spółki nadal odfiltrowane. Komunikat wskazuje liczbę nieprzypisanych wpisów. Wykaz zachowuje oryginalne przypisania, a rozliczenie ma świadomie wybranego nabywcę.

CleanFleet v1.56.10 / Bill 1.0.14: faktura z wybranych aut ma osobną pozycję dla każdego wpisu: opis usługi + tablica, ilość 1 i cena prania. Suma i każda cena są kontrolowane względem bazy. Nowy tryb nie tworzy ani nie udostępnia osobnego załącznika; wykaz jest w fakturze PDF i XML KSeF. Ustawienia kolumn i podsumowań załącznika są ukryte w trybie Bill. Zachowane osobne wystawienie i wysyłka, wybór nieprzypisanych aut oraz powiązanie rozliczenia z listą prań.

CleanFleet v1.56.15: przejście po utworzeniu szkicu faktury z aut oraz otwarcie faktury z rozliczenia aktywują zakładkę Bill w Pack. Widok i stan CleanFleet pozostają otwarte; uruchomienie poza Pack zachowuje bezpośrednie przejście do Bill.

CleanFleet v1.56.16: podpowiedź ostatnio wybranej kategorii i firmy dla sprzedawcy z KSeF przy kolejnym imporcie kosztów. Wymaga potwierdzenia pozycji przed zapisem.
