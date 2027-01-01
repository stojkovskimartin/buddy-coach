/**
 * Independent, curated catalogue of worldwide endurance events (marathons, half marathons,
 * trail/ultra, full- and half-distance Ironman/Challenge, and Olympic triathlons).
 *
 * Pure data and helpers with no UI or backend dependencies. Official links are top-level
 * HTTPS homepages only; dates are months, so the athlete always enters the official race date.
 *
 * The comment above each race names where its month (and its distance, where one is given) was
 * checked on 31 December 2026. "Not checked at the organiser" means that the organiser's page could
 * not be read or gave no date: the month then comes from the other source named. A distance that no
 * comment mentions is the standard one of its kind (42.195, 21.0975, 226, 113 or 51.5 km).
 */
import type { Locale } from "./i18n";

export type RaceCategory =
  | "marathon"
  | "half_marathon"
  | "trail"
  | "ironman"
  | "half_ironman"
  | "triathlon";

export type RaceRegion = "europe" | "north_america" | "asia_pacific" | "other";

/** Strictly matches GoalIn["sport"] for endurance_event goals (no trail_running enum in API). */
export type RaceSport = "running" | "triathlon";

export interface RaceEvent {
  readonly id: string;
  readonly name: string;
  readonly category: RaceCategory;
  readonly sport: RaceSport;
  readonly distanceKm: number;
  /** True when the event is a multi-distance festival and `distanceKm` is its flagship course. */
  readonly isFlagshipDistance?: boolean;
  readonly city: string;
  readonly country: string;
  readonly region: RaceRegion;
  /** 1 = January .. 12 = December, of the newest edition announced. A hint only. */
  readonly typicalMonth: number;
  readonly website: string;
  readonly notes: Readonly<Record<Locale, string>>;
}

interface RawRaceEvent extends Omit<RaceEvent, "notes"> {
  readonly notes: Readonly<Record<Exclude<Locale, "de">, string>>;
}

export interface RaceGoalPrefill {
  readonly goal_type: "endurance_event";
  readonly title: string;
  readonly sport: RaceSport;
  readonly event_distance_km: number;
}

export interface RaceFilter {
  readonly category?: RaceCategory | "all";
  readonly region?: RaceRegion | "all";
  readonly query?: string;
}

export const RACE_CATEGORIES: readonly RaceCategory[] = [
  "marathon",
  "half_marathon",
  "trail",
  "ironman",
  "half_ironman",
  "triathlon",
];

export const RACE_REGIONS: readonly RaceRegion[] = [
  "europe",
  "north_america",
  "asia_pacific",
  "other",
];

const RAW_RACES: readonly RawRaceEvent[] = [
  // Marathons (42.195 km)
  {
    // Checked: bmw-berlin-marathon.com (26 Sep 2027).
    id: "berlin-marathon",
    name: "Berlin Marathon",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "Berlin",
    country: "Germany",
    region: "europe",
    typicalMonth: 9,
    website: "https://www.bmw-berlin-marathon.com",
    notes: {
      en: "Fast, flat World Marathon Major; ballot entry opens months ahead.",
      mk: "Брз и рамен светски мејџор; пријавите преку лотарија се отвораат месеци однапред.",
    },
  },
  {
    // Checked: londonmarathonevents.co.uk (24-25 Apr 2027).
    id: "london-marathon",
    name: "TCS London Marathon",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "London",
    country: "United Kingdom",
    region: "europe",
    typicalMonth: 4,
    website: "https://www.tcslondonmarathon.com",
    notes: {
      en: "Iconic flat Thames-side World Marathon Major with ballot and charity entries.",
      mk: "Култен рамен светски мејџор низ Лондон со лотарија и хуманитарни места.",
    },
  },
  {
    // Checked: baa.org (19 Apr 2027).
    id: "boston-marathon",
    name: "Boston Marathon",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "Boston",
    country: "United States",
    region: "north_america",
    typicalMonth: 4,
    website: "https://www.baa.org",
    notes: {
      en: "World's oldest annual marathon; requires a qualifying time for most runners.",
      mk: "Најстариот годишен маратон во светот; за повеќето тркачи е потребна норма.",
    },
  },
  {
    // Checked: chicagomarathon.com (10 Oct 2027).
    id: "chicago-marathon",
    name: "Bank of America Chicago Marathon",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "Chicago",
    country: "United States",
    region: "north_america",
    typicalMonth: 10,
    website: "https://www.chicagomarathon.com",
    notes: {
      en: "Flat, fast loop course through 29 Chicago neighbourhoods.",
      mk: "Рамна и брза кружна патека низ 29 населби во Чикаго.",
    },
  },
  {
    // Not checked at the organiser: nyrr.org not reachable; marathon.tokyo names the first Sunday in November.
    id: "new-york-marathon",
    name: "TCS New York City Marathon",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "New York",
    country: "United States",
    region: "north_america",
    typicalMonth: 11,
    website: "https://www.nyrr.org",
    notes: {
      en: "Rolling five-borough World Marathon Major with bridges and massive crowds.",
      mk: "Светски мејџор низ петте делови на Њујорк со мостови и огромна публика.",
    },
  },
  {
    // Checked: marathon.tokyo (7 Mar 2027).
    id: "tokyo-marathon",
    name: "Tokyo Marathon",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "Tokyo",
    country: "Japan",
    region: "asia_pacific",
    typicalMonth: 3,
    website: "https://www.marathon.tokyo",
    notes: {
      en: "Smooth city-centre World Marathon Major with cool spring conditions.",
      mk: "Градски светски мејџор со свежи пролетни услови и одлична организација.",
    },
  },
  {
    // Checked: tcssydneymarathon.com (29 Aug 2027, 42.195 km).
    id: "sydney-marathon",
    name: "TCS Sydney Marathon",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "Sydney",
    country: "Australia",
    region: "asia_pacific",
    typicalMonth: 8,
    website: "https://www.tcssydneymarathon.com",
    notes: {
      en: "Harbour Bridge start and Opera House finish; rolling southern-winter marathon.",
      mk: "Старт преку Харбор Бриџ и финиш кај Операта во Сиднеј.",
    },
  },
  {
    // Not checked at the organiser: schneiderelectricparismarathon.com not reachable; jds.fr says 4 Apr 2027.
    id: "paris-marathon",
    name: "Schneider Electric Marathon de Paris",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "Paris",
    country: "France",
    region: "europe",
    typicalMonth: 4,
    website: "https://www.schneiderelectricparismarathon.com",
    notes: {
      en: "Scenic European spring marathon along the Seine and central landmarks.",
      mk: "Сликовит пролетен маратон покрај Сена и знаменитостите на Париз.",
    },
  },
  {
    // Not checked at the organiser: no date on valenciaciudaddelrunning.com; officialpress.es says 5 Dec 2027.
    id: "valencia-marathon",
    name: "Valencia Marathon Trinidad Alfonso",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "Valencia",
    country: "Spain",
    region: "europe",
    typicalMonth: 12,
    website: "https://www.valenciaciudaddelrunning.com",
    notes: {
      en: "Fast late-season course with mild Mediterranean weather.",
      mk: "Брза патека на крајот од сезоната со благо медитеранско време.",
    },
  },
  {
    // Checked: skopskimaraton.com.mk (4 Oct 2026).
    id: "skopje-marathon",
    name: "Skopje Marathon",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "Skopje",
    country: "North Macedonia",
    region: "europe",
    typicalMonth: 10,
    website: "https://skopskimaraton.com.mk",
    notes: {
      en: "North Macedonia's flagship autumn marathon; also offers a half marathon and relays.",
      mk: "Најголемиот есенски маратон во Македонија; нуди и полумаратон и штафети.",
    },
  },
  {
    // Not checked at the organiser: no current date on athensauthenticmarathon.gr; thisisathens.org says 7-8 Nov 2026.
    id: "athens-marathon",
    name: "Athens Marathon, The Authentic",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "Athens",
    country: "Greece",
    region: "europe",
    typicalMonth: 11,
    website: "https://www.athensauthenticmarathon.gr",
    notes: {
      en: "Historic point-to-point course from Marathon with a sustained middle climb.",
      mk: "Историска патека од Маратон до Атина со долг среден успон.",
    },
  },
  {
    // Not checked at the organiser: zurichmarathon.ch not reachable; zuerich.com (city tourism) says 11 Apr 2027.
    id: "zurich-marathon",
    name: "Zurich Marathon",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "Zurich",
    country: "Switzerland",
    region: "europe",
    typicalMonth: 4,
    website: "https://www.zurichmarathon.ch",
    notes: {
      en: "Fast lakeside spring course along Lake Zurich and the city centre.",
      mk: "Брза пролетна патека покрај Циришкото Езеро и центарот на градот.",
    },
  },
  {
    // Checked: capetownmarathon.com (24 May 2026, 22-23 May 2027) and worldmarathonmajors.com (a Major from 2027).
    id: "cape-town-marathon",
    name: "Sanlam Cape Town Marathon",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "Cape Town",
    country: "South Africa",
    region: "other",
    typicalMonth: 5,
    website: "https://www.capetownmarathon.com",
    notes: {
      en: "Africa's first Abbott World Marathon Major (from 2027), run beneath Table Mountain.",
      mk: "Првиот африкански маратон во Abbott World Marathon Majors (од 2027), под Тејбл Маунтин.",
    },
  },
  {
    // Checked: maratondebuenosaires.com (19 Sep 2027, 42K).
    id: "buenos-aires-marathon",
    name: "Buenos Aires Marathon",
    category: "marathon",
    sport: "running",
    distanceKm: 42.195,
    city: "Buenos Aires",
    country: "Argentina",
    region: "other",
    typicalMonth: 9,
    website: "https://www.maratondebuenosaires.com",
    notes: {
      en: "Fast, wide-boulevard marathon and one of South America's largest road races.",
      mk: "Брз маратон низ широки булевари и една од најголемите трки во Јужна Америка.",
    },
  },

  // Half marathons (21.0975 km)
  {
    // Checked: cphhalf.dk (19 Sep 2027).
    id: "copenhagen-half",
    name: "Copenhagen Half Marathon",
    category: "half_marathon",
    sport: "running",
    distanceKm: 21.0975,
    city: "Copenhagen",
    country: "Denmark",
    region: "europe",
    typicalMonth: 9,
    website: "https://cphhalf.dk",
    notes: {
      en: "Super-fast SuperHalfs course known for personal-best times.",
      mk: "Исклучително брза SuperHalfs патека позната по лични рекорди.",
    },
  },
  {
    // Not checked at the organiser: no date on valenciaciudaddelrunning.com; officialpress.es says 24 Oct 2027.
    id: "valencia-half",
    name: "Valencia Half Marathon",
    category: "half_marathon",
    sport: "running",
    distanceKm: 21.0975,
    city: "Valencia",
    country: "Spain",
    region: "europe",
    typicalMonth: 10,
    website: "https://www.valenciaciudaddelrunning.com",
    notes: {
      en: "World-record-fast SuperHalfs race with flat wide turns.",
      mk: "Светски брза SuperHalfs трка со рамна и широка патека.",
    },
  },
  {
    // Checked: runczech.com (3 Apr 2027).
    id: "prague-half",
    name: "Prague Half Marathon",
    category: "half_marathon",
    sport: "running",
    distanceKm: 21.0975,
    city: "Prague",
    country: "Czechia",
    region: "europe",
    typicalMonth: 4,
    website: "https://www.runczech.com",
    notes: {
      en: "Fast riverside SuperHalfs course through historic Prague bridges.",
      mk: "Брза SuperHalfs патека покрај реката и историските мостови во Прага.",
    },
  },
  {
    // Checked: maratonaclubedeportugal.com (7 Mar 2027).
    id: "lisbon-half",
    name: "Lisbon Half Marathon",
    category: "half_marathon",
    sport: "running",
    distanceKm: 21.0975,
    city: "Lisbon",
    country: "Portugal",
    region: "europe",
    typicalMonth: 3,
    website: "https://maratonaclubedeportugal.com",
    notes: {
      en: "Famous bridge start across the 25 de Abril Bridge with a flat coastal run.",
      mk: "Познат старт преку мостот 25 Април и рамен финиш покрај водата.",
    },
  },
  {
    // Checked: generali-berliner-halbmarathon.de (4 Apr 2027).
    id: "berlin-half",
    name: "Berlin Half Marathon",
    category: "half_marathon",
    sport: "running",
    distanceKm: 21.0975,
    city: "Berlin",
    country: "Germany",
    region: "europe",
    typicalMonth: 4,
    website: "https://www.generali-berliner-halbmarathon.de",
    notes: {
      en: "Flat, wide SuperHalfs loop passing Brandenburg Gate.",
      mk: "Рамна и широка SuperHalfs патека покрај Бранденбуршката порта.",
    },
  },
  {
    // Checked: greatrun.org (12 Sep 2027).
    id: "great-north-run",
    name: "Great North Run",
    category: "half_marathon",
    sport: "running",
    distanceKm: 21.0975,
    city: "Newcastle",
    country: "United Kingdom",
    region: "europe",
    typicalMonth: 9,
    website: "https://www.greatrun.org",
    notes: {
      en: "World's largest half marathon, finishing on the coast at South Shields.",
      mk: "Најголемиот полумаратон во светот со финиш на брегот во Саут Шилдс.",
    },
  },
  {
    // Checked: events.hakuapp.com, the entry page of New York Road Runners (21 Mar 2027).
    id: "nyc-half",
    name: "United Airlines NYC Half",
    category: "half_marathon",
    sport: "running",
    distanceKm: 21.0975,
    city: "New York",
    country: "United States",
    region: "north_america",
    typicalMonth: 3,
    website: "https://www.nyrr.org",
    notes: {
      en: "Spring half marathon from Brooklyn through Times Square to Central Park.",
      mk: "Пролетен полумаратон од Бруклин преку Тајмс Сквер до Централ Парк.",
    },
  },
  {
    // Checked: melbournemarathon.com.au (16-17 Oct 2027, 21.1 km).
    id: "melbourne-half",
    name: "Melbourne Half Marathon",
    category: "half_marathon",
    sport: "running",
    distanceKm: 21.0975,
    city: "Melbourne",
    country: "Australia",
    region: "asia_pacific",
    typicalMonth: 10,
    website: "https://melbournemarathon.com.au",
    notes: {
      en: "Fast spring course finishing on the grass of the Melbourne Cricket Ground.",
      mk: "Брза патека со финиш на тревата на стадионот MCG во Мелбурн.",
    },
  },
  {
    // Checked: mediamaratonbogota.com (25 Jul 2027, 21K).
    id: "bogota-half",
    name: "Media Maratón de Bogotá",
    category: "half_marathon",
    sport: "running",
    distanceKm: 21.0975,
    city: "Bogotá",
    country: "Colombia",
    region: "other",
    typicalMonth: 7,
    website: "https://www.mediamaratonbogota.com",
    notes: {
      en: "High-altitude (~2,600 m) road half marathon; allow extra acclimatisation.",
      mk: "Полумаратон на висока надморска височина (~2.600 м); планирај аклиматизација.",
    },
  },

  // Trail & ultra (sport: "running", goal_type: "endurance_event")
  {
    // Checked: montblanc.utmb.world (25 Aug 2027, "approximately 170 kilometers").
    id: "utmb-mont-blanc",
    name: "UTMB Mont-Blanc",
    category: "trail",
    sport: "running",
    distanceKm: 171,
    isFlagshipDistance: true,
    city: "Chamonix",
    country: "France / Italy / Switzerland",
    region: "europe",
    typicalMonth: 8,
    website: "https://montblanc.utmb.world",
    notes: {
      en: "Flagship alpine 100-mile loop around Mont Blanc; routes vary slightly by edition.",
      mk: "Главен алпски ултрамаратон околу Мон Блан; патеката благо варира секоја година.",
    },
  },
  {
    // Checked: eiger.utmb.world (14-18 Jul 2027, E101 101 km).
    id: "eiger-ultra-trail",
    name: "Eiger Ultra Trail",
    category: "trail",
    sport: "running",
    distanceKm: 101,
    isFlagshipDistance: true,
    city: "Grindelwald",
    country: "Switzerland",
    region: "europe",
    typicalMonth: 7,
    website: "https://eiger.utmb.world",
    notes: {
      en: "Flagship E101 course beneath the Eiger North Face; shorter distances also exist.",
      mk: "Главна E101 патека под северната страна на Ајгер; има и пократки дистанци.",
    },
  },
  {
    // Checked: lavaredo.utmb.world (25 Jun 2027, 120 km).
    id: "lavaredo-ultra-trail",
    name: "Lavaredo Ultra Trail",
    category: "trail",
    sport: "running",
    distanceKm: 120,
    isFlagshipDistance: true,
    city: "Cortina d'Ampezzo",
    country: "Italy",
    region: "europe",
    typicalMonth: 6,
    website: "https://lavaredo.utmb.world",
    notes: {
      en: "Flagship Dolomites ultra past Tre Cime di Lavaredo; festival offers shorter options.",
      mk: "Главен ултрамаратон низ Доломитите покрај Тре Чиме; има и пократки трки.",
    },
  },
  {
    // Checked: ohridultratrail.com (21 May 2027, 105 km); itra.run measured 105.43 km in 2026.
    id: "ohrid-ultra-trail",
    name: "Ohrid Ultra-Trail",
    category: "trail",
    sport: "running",
    distanceKm: 105,
    isFlagshipDistance: true,
    city: "Ohrid",
    country: "North Macedonia",
    region: "europe",
    typicalMonth: 5,
    website: "https://ohridultratrail.com",
    notes: {
      en: "Flagship mountain ultra across Galičica above Lake Ohrid; multiple distances offered.",
      mk: "Главен планински ултрамаратон низ Галичица над Охридското Езеро; повеќе дистанци.",
    },
  },
  {
    // Checked: wser.org (26-27 Jun 2027, 100.2 miles).
    id: "western-states-100",
    name: "Western States 100",
    category: "trail",
    sport: "running",
    distanceKm: 161,
    city: "Olympic Valley",
    country: "United States",
    region: "north_america",
    typicalMonth: 6,
    website: "https://www.wser.org",
    notes: {
      en: "Classic Sierra Nevada 100-mile trail race with hot canyon climbs; qualifier required.",
      mk: "Класична трка од 100 милји низ Сиера Невада; потребна е квалификација и лотарија.",
    },
  },
  {
    // Checked: leadvilleraceseries.com (21 Aug 2027, 100 miles).
    id: "leadville-100",
    name: "Leadville Trail 100 Run",
    category: "trail",
    sport: "running",
    distanceKm: 161,
    city: "Leadville",
    country: "United States",
    region: "north_america",
    typicalMonth: 8,
    website: "https://www.leadvilleraceseries.com",
    notes: {
      en: "High-altitude Rocky Mountains 100-miler crossing Hope Pass twice.",
      mk: "Планински ултрамаратон на голема височина во Карпестите Планини.",
    },
  },
  {
    // Checked: en.mtfuji100.com (23-25 Apr 2027, 165.3 km).
    id: "mt-fuji-100",
    name: "Mt. Fuji 100",
    category: "trail",
    sport: "running",
    distanceKm: 165,
    isFlagshipDistance: true,
    city: "Fujiyoshida",
    country: "Japan",
    region: "asia_pacific",
    typicalMonth: 4,
    website: "https://mtfuji100.com",
    notes: {
      en: "Flagship 100-mile loop around Mount Fuji; routes vary slightly by edition.",
      mk: "Главен ултрамаратон околу планината Фуџи; патеката благо варира по изданија.",
    },
  },
  {
    // Checked: tarawera.utmb.world (13-14 Feb 2027, T102 102 km).
    id: "tarawera-ultra",
    name: "Tarawera Ultra-Trail",
    category: "trail",
    sport: "running",
    distanceKm: 102,
    isFlagshipDistance: true,
    city: "Rotorua",
    country: "New Zealand",
    region: "asia_pacific",
    typicalMonth: 2,
    website: "https://tarawera.utmb.world",
    notes: {
      en: "Flagship 102 km course through native forest and lakes; shorter trails offered.",
      mk: "Главна патека од 102 км низ шуми и езера во Нов Зеланд; има и пократки трки.",
    },
  },
  {
    // Checked: comrades.com (13 Jun 2027). Not checked: the distance is not on the page.
    id: "comrades-marathon",
    name: "Comrades Marathon",
    category: "trail",
    sport: "running",
    distanceKm: 89,
    isFlagshipDistance: true,
    city: "Durban / Pietermaritzburg",
    country: "South Africa",
    region: "other",
    typicalMonth: 6,
    website: "https://www.comrades.com",
    notes: {
      en: "Historic road ultramarathon alternating Up and Down years (~86–90 km).",
      mk: "Историски друмски ултрамаратон кој се менува нагоре/надолу (~86–90 км).",
    },
  },
  {
    // Checked: ultratrailcapetown.com (20-22 Nov 2026, UT100 100 km).
    id: "ultra-trail-cape-town",
    name: "Ultra-Trail Cape Town",
    category: "trail",
    sport: "running",
    distanceKm: 100,
    isFlagshipDistance: true,
    city: "Cape Town",
    country: "South Africa",
    region: "other",
    typicalMonth: 11,
    website: "https://www.ultratrailcapetown.com",
    notes: {
      en: "Flagship 100 km technical course around Table Mountain; multiple distances exist.",
      mk: "Главна техничка патека од 100 км околу Тејбл Маунтин; има повеќе дистанци.",
    },
  },

  // Full-distance Ironman® & Challenge Family (226 km)
  {
    // Not checked at the organiser: ironman.com not reachable; tri247.com says 9 Oct 2027.
    id: "ironman-kona",
    name: "IRONMAN World Championship Kona",
    category: "ironman",
    sport: "triathlon",
    distanceKm: 226,
    city: "Kailua-Kona",
    country: "United States",
    region: "north_america",
    typicalMonth: 10,
    website: "https://www.ironman.com",
    notes: {
      en: "Full-distance world championship in heat and crosswinds; qualification required.",
      mk: "Светско првенство на полна дистанца во жештина и ветер; потребна е квалификација.",
    },
  },
  {
    // Not checked at the organiser: ironman.com not reachable; tri247.com says 27 Jun 2027.
    id: "ironman-frankfurt",
    name: "IRONMAN Frankfurt",
    category: "ironman",
    sport: "triathlon",
    distanceKm: 226,
    city: "Frankfurt",
    country: "Germany",
    region: "europe",
    typicalMonth: 6,
    website: "https://www.ironman.com",
    notes: {
      en: "European Championship full-distance race with a flat riverside marathon.",
      mk: "Европско првенство на полна дистанца со рамен маратон покрај реката Мајна.",
    },
  },
  {
    // Not checked at the organiser: ironman.com not reachable; interlaken.swiss (tourism) says 4 Jul 2027, 226 km.
    id: "ironman-switzerland",
    name: "IRONMAN Switzerland Thun",
    category: "ironman",
    sport: "triathlon",
    distanceKm: 226,
    city: "Thun",
    country: "Switzerland",
    region: "europe",
    typicalMonth: 7,
    website: "https://www.ironman.com",
    notes: {
      en: "Alpine-view swim in Lake Thun followed by a rolling Bernese Oberland bike leg.",
      mk: "Пливање во езерото Тун со алпски поглед и ридска велосипедска делница.",
    },
  },
  {
    // Not checked at the organiser: ironman.com not reachable; running.life says 6 Jun 2027.
    id: "ironman-hamburg",
    name: "IRONMAN Hamburg",
    category: "ironman",
    sport: "triathlon",
    distanceKm: 226,
    city: "Hamburg",
    country: "Germany",
    region: "europe",
    typicalMonth: 6,
    website: "https://www.ironman.com",
    notes: {
      en: "Fast, flat full-distance course starting in the Inner Alster lake.",
      mk: "Брза и рамна полна дистанца со старт во езерото Алстер во Хамбург.",
    },
  },
  {
    // Checked: challenge-roth.com (4 Jul 2027, 3.8 + 180 + 42.2 km).
    id: "challenge-roth",
    name: "Challenge Roth",
    category: "ironman",
    sport: "triathlon",
    distanceKm: 226,
    city: "Roth",
    country: "Germany",
    region: "europe",
    typicalMonth: 7,
    website: "https://www.challenge-roth.com",
    notes: {
      en: "Challenge Family full-distance triathlon (not Ironman®), famed for Solar Hill crowds.",
      mk: "Challenge Family триатлон на полна дистанца (не е Ironman®), познат по Солар Хил.",
    },
  },
  {
    // Not checked at the organiser: ironman.com not reachable; tropicalnorthqueensland.org.au (tourism) says 12-13 Jun 2027.
    id: "ironman-cairns",
    name: "IRONMAN Cairns",
    category: "ironman",
    sport: "triathlon",
    distanceKm: 226,
    city: "Cairns",
    country: "Australia",
    region: "asia_pacific",
    typicalMonth: 6,
    website: "https://www.ironman.com",
    notes: {
      en: "Tropical coastal full-distance race with a scenic Highway bike course.",
      mk: "Тропска крајбрежна полна дистанца со сликовита велосипедска патека.",
    },
  },
  {
    // Not checked at the organiser: ironman.com not reachable; mosselbayadvertiser.com and endurance.biz say 18 Apr 2027, moved from Gqeberha to Mossel Bay.
    id: "ironman-south-africa",
    name: "IRONMAN South Africa",
    category: "ironman",
    sport: "triathlon",
    distanceKm: 226,
    city: "Mossel Bay",
    country: "South Africa",
    region: "other",
    typicalMonth: 4,
    website: "https://www.ironman.com",
    notes: {
      en: "African Championship full-distance race with ocean swim and coastal winds.",
      mk: "Африканско првенство на полна дистанца со океанско пливање и крајбрежен ветер.",
    },
  },
  {
    // Checked: unlimitedsports.com.br, the organiser (13 Jun 2027).
    id: "ironman-brazil",
    name: "IRONMAN Brazil",
    category: "ironman",
    sport: "triathlon",
    distanceKm: 226,
    city: "Florianópolis",
    country: "Brazil",
    region: "other",
    typicalMonth: 6,
    website: "https://www.ironman.com",
    notes: {
      en: "Popular fast full-distance race in southern Brazil.",
      mk: "Популарна и брза трка на полна дистанца во јужен Бразил.",
    },
  },

  // Half-distance / 70.3® (113 km, where not said otherwise)
  {
    // Not checked at the organiser: ironman.com not reachable; zellamsee-kaprun.com (tourism) says 29 Aug 2027.
    id: "ironman-703-zell-am-see",
    name: "IRONMAN 70.3 Zell am See-Kaprun",
    category: "half_ironman",
    sport: "triathlon",
    distanceKm: 113,
    city: "Zell am See",
    country: "Austria",
    region: "europe",
    typicalMonth: 8,
    website: "https://www.ironman.com",
    notes: {
      en: "Scenic alpine middle-distance triathlon with a crystal-clear lake swim.",
      mk: "Сликовит алпски полу-триатлон со пливање во бистро планинско езеро.",
    },
  },
  {
    // Not checked at the organiser: ironman.com not reachable; myswitzerland.com (tourism) says 6 Jun 2027, 113 km.
    id: "ironman-703-switzerland",
    name: "IRONMAN 70.3 Switzerland",
    category: "half_ironman",
    sport: "triathlon",
    distanceKm: 113,
    city: "Rapperswil-Jona",
    country: "Switzerland",
    region: "europe",
    typicalMonth: 6,
    website: "https://www.ironman.com",
    notes: {
      en: "Classic Lake Zurich middle-distance course with rolling hills and castle steps.",
      mk: "Класична средна дистанца на Циришкото Езеро со ридови и стапки низ стариот град.",
    },
  },
  {
    // Checked: thechampionship.de (23 May 2027, 2 + 80 + 18 km).
    id: "the-championship-samorin",
    name: "The Championship Šamorín",
    category: "half_ironman",
    sport: "triathlon",
    distanceKm: 100,
    city: "Šamorín",
    country: "Slovakia",
    region: "europe",
    typicalMonth: 5,
    website: "https://thechampionship.de",
    notes: {
      en: "Challenge Family middle-distance championship (not Ironman®): 2 km swim, 80 km bike, 18 km run on a fast, flat course.",
      mk: "Challenge Family првенство на средна дистанца (не е Ironman®): 2 км пливање, 80 км велосипед, 18 км трчање на брза и рамна патека.",
    },
  },
  {
    // Not checked at the organiser: ironman.com not reachable; slowtwitch.com says 3 Apr 2027.
    id: "ironman-703-oceanside",
    name: "IRONMAN 70.3 Oceanside",
    category: "half_ironman",
    sport: "triathlon",
    distanceKm: 113,
    city: "Oceanside",
    country: "United States",
    region: "north_america",
    typicalMonth: 4,
    website: "https://www.ironman.com",
    notes: {
      en: "Early-season California harbour swim with rolling coastal hills.",
      mk: "Рана сезонска трка во Калифорнија со пливање во пристаниште и ридска патека.",
    },
  },
  {
    // Not checked at the organiser: ironman.com not reachable; runningcalendar.com.au says 21 Mar 2027, 113 km.
    id: "ironman-703-geelong",
    name: "IRONMAN 70.3 Geelong",
    category: "half_ironman",
    sport: "triathlon",
    distanceKm: 113,
    city: "Geelong",
    country: "Australia",
    region: "asia_pacific",
    typicalMonth: 3,
    website: "https://www.ironman.com",
    notes: {
      en: "Flat, beginner-friendly waterfront middle-distance triathlon.",
      mk: "Рамна и погодна за почетници средна дистанца покрај заливот.",
    },
  },

  // Olympic & classic triathlon (51.5 km)
  {
    // Checked: triathlon.org and hamburgtriathlon.com (8-12 Sep 2027, the Championship Finals). Not checked: the open race's distance is not on the pages.
    id: "wtcs-hamburg",
    name: "Hamburg Wasser World Triathlon",
    category: "triathlon",
    sport: "triathlon",
    distanceKm: 51.5,
    city: "Hamburg",
    country: "Germany",
    region: "europe",
    typicalMonth: 9,
    website: "https://www.triathlon.org",
    notes: {
      en: "Age-group Olympic-distance race alongside the World Triathlon Championship weekend.",
      mk: "Олимписка дистанца за рекреативци покрај викендот на светското првенство.",
    },
  },
  {
    // Checked: supertri.com, the organiser (22 Aug 2027, 1.5 + 40 + 10 km).
    id: "chicago-triathlon",
    name: "Chicago Triathlon",
    category: "triathlon",
    sport: "triathlon",
    distanceKm: 51.5,
    city: "Chicago",
    country: "United States",
    region: "north_america",
    typicalMonth: 8,
    website: "https://www.chicagotriathlon.com",
    notes: {
      en: "Large urban Olympic-distance triathlon with a Lake Michigan harbour swim.",
      mk: "Голем градски олимписки триатлон со пливање во езерото Мичиген.",
    },
  },
  {
    // Checked: noosatri.com.au (27-31 Oct 2027); runningcalendar.com.au: triathlon on 31 Oct, 51.5 km.
    id: "noosa-triathlon",
    name: "Noosa Triathlon",
    category: "triathlon",
    sport: "triathlon",
    distanceKm: 51.5,
    city: "Noosa",
    country: "Australia",
    region: "asia_pacific",
    typicalMonth: 10,
    website: "https://noosatri.com.au",
    notes: {
      en: "World's largest Olympic-distance triathlon festival on the Sunshine Coast.",
      mk: "Најголемиот фестивал на олимписки триатлон во светот на Саншајн Коуст.",
    },
  },
];

const RACE_NOTES_DE: Readonly<Record<string, string>> = {
  "berlin-marathon": "Schneller, flacher World Marathon Major; die Verlosung öffnet Monate im Voraus.",
  "london-marathon": "Kultiger, flacher World Marathon Major entlang der Themse mit Los- und Charity-Plätzen.",
  "boston-marathon": "Ältester jährlicher Marathon der Welt; für die meisten Läufer ist eine Qualifikationszeit nötig.",
  "chicago-marathon": "Flacher, schneller Rundkurs durch 29 Stadtteile von Chicago.",
  "new-york-marathon": "Welliges World Marathon Major durch fünf Stadtbezirke mit Brücken und riesigem Publikum.",
  "tokyo-marathon": "Flacher Innenstadt-Major mit kühlen Frühlingsbedingungen und Top-Organisation.",
  "sydney-marathon": "Start über die Harbour Bridge und Ziel am Opernhaus; welliger Marathon im Südhalbkugel-Winter.",
  "paris-marathon": "Malerischer europäischer Frühjahrsmarathon entlang der Seine und zentraler Sehenswürdigkeiten.",
  "valencia-marathon": "Schneller Spätsaison-Kurs mit mildem Mittelmeerwetter.",
  "skopje-marathon": "Nordmazedoniens grösster Herbstmarathon; bietet auch Halbmarathon und Staffeln.",
  "athens-marathon": "Historische Punkt-zu-Punkt-Strecke ab Marathon mit langem Anstieg in der Mitte.",
  "zurich-marathon": "Schnelle Frühjahrsstrecke entlang des Zürichsees und durch die Innenstadt.",
  "cape-town-marathon": "Afrikas erster Abbott World Marathon Major (ab 2027), unterhalb des Tafelbergs.",
  "buenos-aires-marathon": "Schneller Marathon über breite Boulevards und eines der grössten Strassenrennen Südamerikas.",
  "copenhagen-half": "Extrem schneller SuperHalfs-Kurs, bekannt für persönliche Bestzeiten.",
  "valencia-half": "Weltrekordschnelles SuperHalfs-Rennen mit flachen, weiten Kurven.",
  "prague-half": "Schnelle SuperHalfs-Flussstrecke über Prags historische Brücken.",
  "lisbon-half": "Berühmter Brückenstart über die Brücke des 25. April mit flachem Küstenabschnitt.",
  "berlin-half": "Flacher, breiter SuperHalfs-Rundkurs vorbei am Brandenburger Tor.",
  "great-north-run": "Grösster Halbmarathon der Welt mit Ziel an der Küste in South Shields.",
  "nyc-half": "Frühjahrshalbmarathon von Brooklyn über den Times Square in den Central Park.",
  "melbourne-half": "Schneller Kurs mit Zieleinlauf auf dem Rasen des Melbourne Cricket Ground.",
  "bogota-half": "Strassenhalbmarathon in grosser Höhe (~2.600 m); plane zusätzliche Akklimatisierung ein.",
  "utmb-mont-blanc": "Alpine Hauptdistanz (100 Meilen) rund um den Mont Blanc; die Strecke variiert leicht je Ausgabe.",
  "eiger-ultra-trail": "E101-Hauptstrecke unterhalb der Eiger-Nordwand; auch kürzere Distanzen verfügbar.",
  "lavaredo-ultra-trail": "Dolomiten-Hauptstrecke vorbei an den Drei Zinnen; das Festival bietet auch kürzere Rennen.",
  "ohrid-ultra-trail": "Hauptdistanz über den Galičica-Pass oberhalb des Ohridsees; mehrere Distanzen im Angebot.",
  "western-states-100": "Klassischer 100-Meilen-Trail durch die Sierra Nevada mit heissen Schluchtanstiegen; Qualifikation nötig.",
  "leadville-100": "Höhen-Ultralauf in den Rocky Mountains mit zweimaligem Überqueren des Hope Pass.",
  "mt-fuji-100": "Hauptdistanz rund um den Mount Fuji; die Streckenführung variiert leicht je Ausgabe.",
  "tarawera-ultra": "102-km-Hauptstrecke durch Wald und Seen in Neuseeland; auch kürzere Trails verfügbar.",
  "comrades-marathon": "Historischer Strassen-Ultramarathon im Wechsel zwischen Up- und Down-Jahr (~86–90 km).",
  "ultra-trail-cape-town": "Technische 100-km-Hauptstrecke rund um den Tafelberg; mehrere Distanzen verfügbar.",
  "ironman-kona": "Langdistanz-Weltmeisterschaft bei Hitze und Seitenwind; Qualifikation erforderlich.",
  "ironman-frankfurt": "Europameisterschaft auf der Langdistanz mit flachem Main-Marathon.",
  "ironman-switzerland": "Alpenpanorama beim Schwimmen im Thunersee und wellige Radstrecke im Berner Oberland.",
  "ironman-hamburg": "Schnelle, flache Langdistanz mit Start in der Binnenalster.",
  "challenge-roth": "Challenge-Family-Triathlon auf der Langdistanz (nicht Ironman®), berühmt für den Solarer Berg.",
  "ironman-cairns": "Tropische Küsten-Langdistanz mit landschaftlich reizvoller Radstrecke.",
  "ironman-south-africa": "Afrikameisterschaft auf der Langdistanz mit Ozeanschwimmen und Küstenwind.",
  "ironman-brazil": "Beliebtes, schnelles Langdistanzrennen im Süden Brasiliens.",
  "ironman-703-zell-am-see": "Alpiner Mitteldistanz-Triathlon mit kristallklarem Bergsee.",
  "ironman-703-switzerland": "Klassische Mitteldistanz am Zürichsee mit Hügeln und Schlosstreppen.",
  "the-championship-samorin": "Challenge-Family-Meisterschaft auf der Mitteldistanz (nicht Ironman®): 2 km Schwimmen, 80 km Rad, 18 km Laufen auf schnellem, flachem Kurs.",
  "ironman-703-oceanside": "Frühes Saisonrennen in Kalifornien mit Hafenschwimmen und welliger Küstenstrecke.",
  "ironman-703-geelong": "Flache, einsteigerfreundliche Mitteldistanz an der Uferpromenade.",
  "wtcs-hamburg": "Olympische Distanz für Altersklassen parallel zum Weltmeisterschafts-Wochenende.",
  "chicago-triathlon": "Grosser städtischer Triathlon über die olympische Distanz mit Schwimmen im Lake Michigan.",
  "noosa-triathlon": "Grösstes olympisches Triathlon-Festival der Welt an der Sunshine Coast.",
};

/** Countries and cities by their English name. */
const PLACE_NAMES: Readonly<Record<string, { readonly de: string; readonly mk: string }>> = {
  Germany: { de: "Deutschland", mk: "Германија" },
  "United Kingdom": { de: "Vereinigtes Königreich", mk: "Обединето Кралство" },
  "United States": { de: "USA", mk: "САД" },
  Japan: { de: "Japan", mk: "Јапонија" },
  Australia: { de: "Australien", mk: "Австралија" },
  France: { de: "Frankreich", mk: "Франција" },
  Spain: { de: "Spanien", mk: "Шпанија" },
  "North Macedonia": { de: "Nordmazedonien", mk: "Северна Македонија" },
  Greece: { de: "Griechenland", mk: "Грција" },
  Switzerland: { de: "Schweiz", mk: "Швајцарија" },
  "South Africa": { de: "Südafrika", mk: "Јужна Африка" },
  Argentina: { de: "Argentinien", mk: "Аргентина" },
  Denmark: { de: "Dänemark", mk: "Данска" },
  Czechia: { de: "Tschechien", mk: "Чешка" },
  Portugal: { de: "Portugal", mk: "Португалија" },
  Colombia: { de: "Kolumbien", mk: "Колумбија" },
  Italy: { de: "Italien", mk: "Италија" },
  "New Zealand": { de: "Neuseeland", mk: "Нов Зеланд" },
  Brazil: { de: "Brasilien", mk: "Бразил" },
  Austria: { de: "Österreich", mk: "Австрија" },
  Slovakia: { de: "Slowakei", mk: "Словачка" },
  Berlin: { de: "Berlin", mk: "Берлин" },
  London: { de: "London", mk: "Лондон" },
  Boston: { de: "Boston", mk: "Бостон" },
  Chicago: { de: "Chicago", mk: "Чикаго" },
  "New York": { de: "New York", mk: "Њујорк" },
  Tokyo: { de: "Tokio", mk: "Токио" },
  Sydney: { de: "Sydney", mk: "Сиднеј" },
  Paris: { de: "Paris", mk: "Париз" },
  Valencia: { de: "Valencia", mk: "Валенсија" },
  Skopje: { de: "Skopje", mk: "Скопје" },
  Athens: { de: "Athen", mk: "Атина" },
  Zurich: { de: "Zürich", mk: "Цирих" },
  "Cape Town": { de: "Kapstadt", mk: "Кејптаун" },
  "Buenos Aires": { de: "Buenos Aires", mk: "Буенос Аирес" },
  Copenhagen: { de: "Kopenhagen", mk: "Копенхаген" },
  Prague: { de: "Prag", mk: "Прага" },
  Lisbon: { de: "Lissabon", mk: "Лисабон" },
  Newcastle: { de: "Newcastle", mk: "Њукасл" },
  Melbourne: { de: "Melbourne", mk: "Мелбурн" },
  "Bogotá": { de: "Bogotá", mk: "Богота" },
  Chamonix: { de: "Chamonix", mk: "Шамони" },
  Grindelwald: { de: "Grindelwald", mk: "Гринделвалд" },
  "Cortina d'Ampezzo": { de: "Cortina d'Ampezzo", mk: "Кортина д'Ампецо" },
  Ohrid: { de: "Ohrid", mk: "Охрид" },
  "Olympic Valley": { de: "Olympic Valley", mk: "Олимпик Вали" },
  Leadville: { de: "Leadville", mk: "Ледвил" },
  Fujiyoshida: { de: "Fujiyoshida", mk: "Фуџијошида" },
  Rotorua: { de: "Rotorua", mk: "Роторуа" },
  "Durban / Pietermaritzburg": { de: "Durban / Pietermaritzburg", mk: "Дурбан / Питермарицбург" },
  "Kailua-Kona": { de: "Kailua-Kona", mk: "Каилуа-Кона" },
  Frankfurt: { de: "Frankfurt", mk: "Франкфурт" },
  Thun: { de: "Thun", mk: "Тун" },
  Hamburg: { de: "Hamburg", mk: "Хамбург" },
  Roth: { de: "Roth", mk: "Рот" },
  Cairns: { de: "Cairns", mk: "Кернс" },
  "Mossel Bay": { de: "Mossel Bay", mk: "Мосел Беј" },
  "Florianópolis": { de: "Florianópolis", mk: "Флоријанополис" },
  "Zell am See": { de: "Zell am See", mk: "Цел ам Зе" },
  "Rapperswil-Jona": { de: "Rapperswil-Jona", mk: "Раперсвил-Јона" },
  "Šamorín": { de: "Šamorín", mk: "Шаморин" },
  Oceanside: { de: "Oceanside", mk: "Оушнсајд" },
  Geelong: { de: "Geelong", mk: "Џилонг" },
  Noosa: { de: "Noosa", mk: "Нуса" },
};

function placeName(name: string, locale: Locale): string {
  return locale === "en" ? name : (PLACE_NAMES[name]?.[locale] ?? name);
}

/** Where a race is, in the given language: "Kapstadt, Südafrika". */
export function racePlace(race: RaceEvent, locale: Locale): string {
  const country = race.country.split(" / ").map((name) => placeName(name, locale)).join(" / ");
  return `${placeName(race.city, locale)}, ${country}`;
}

export const RACES: readonly RaceEvent[] = RAW_RACES.map((race) => ({
  ...race,
  notes: { ...race.notes, de: RACE_NOTES_DE[race.id]! },
}));

/** Prefill payload for GoalForm (always create mode, canonical metric km). Without a date: only the
 * month is known, and the training plan tapers towards the day the athlete enters. */
export function raceGoalPrefill(race: RaceEvent): RaceGoalPrefill {
  return {
    goal_type: "endurance_event",
    title: race.name,
    sport: race.sport,
    event_distance_km: race.distanceKm,
  };
}

/** Lower case without accents, so "Bogota" finds "Bogotá". */
function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ß/g, "ss");
}

/** Filter the race catalogue by category, region, and free-text query (in any of the languages). */
export function filterRaces(races: readonly RaceEvent[], filter: RaceFilter): RaceEvent[] {
  const q = plain(filter.query?.trim() ?? "");
  return races.filter((race) => {
    if (filter.category && filter.category !== "all" && race.category !== filter.category) {
      return false;
    }
    if (filter.region && filter.region !== "all" && race.region !== filter.region) {
      return false;
    }
    if (!q) return true;
    const searched = [
      race.name,
      racePlace(race, "en"),
      racePlace(race, "de"),
      racePlace(race, "mk"),
      race.notes.en,
      race.notes.de,
      race.notes.mk,
    ].join(" ");
    return plain(searched).includes(q);
  });
}
