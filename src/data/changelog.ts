// Hand-curated changelog. Surfaced once after each install/update via
// <ChangelogModal>. Update this file every release alongside the version
// bump in package.json — same commit. Keep entries terse: 5-8 bullets
// max per release, user-facing only (no refactor noise).
//
// Order: NEWEST first. The modal shows the entry matching the running
// `__APP_VERSION__`; older entries are visible if the user scrolls in
// the "Historial" view (future).

export interface ChangelogEntry {
  version: string;
  date: string; // ISO YYYY-MM-DD
  highlights: string[];
  /** Same bullets in English; shown when the app is in English (older
   * entries without it fall back to the Spanish ones). */
  highlightsEn?: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "0.7.0",
    date: "2026-12-30",
    highlights: [
      "Draftboard ahora se llama Five Shift. Es la misma app: conserva tus partidas, tus ajustes y tus permisos.",
      "Antes de poner al día tus datos, la app guarda una copia de seguridad.",
      "Si usas varias cuentas, cada una tiene sus propios drafts, chats, planes y Coach.",
      "Los PL se apuntan por separado en SoloQ y en Flex. Si falta un dato, sale un guion y no una cifra inventada.",
      "La Tier List dice de qué rangos y regiones son los datos.",
      "Durante la partida, la app da información y no órdenes, y la IA está apagada.",
      "Si el servidor o el cliente de LoL fallan, la pantalla avisa y se recupera sola.",
    ],
    highlightsEn: [
      "Draftboard is now called Five Shift. It is the same app: your games, settings and permissions stay.",
      "Before updating your data, the app saves a backup.",
      "If you use several accounts, each one has its own drafts, chats, plans and Coach.",
      "LP is tracked separately for Solo/Duo and Flex. If a value is missing you see a dash, never a made-up number.",
      "The Tier List says which ranks and regions its data comes from.",
      "During a game the app gives information, not orders, and the AI is off.",
      "If the server or the LoL client fails, the screen tells you and recovers on its own.",
    ],
  },
  {
    version: "0.6.27",
    date: "2026-12-17",
    highlights: [
      "Inicio vuelve al terminar la partida y permite abrir el draft manual sin perder tus elecciones.",
      "La barra lateral deja de marcar Inicio mientras estás en el draft manual.",
      "Los detalles de la selección siguen abiertos durante la carga de la partida.",
      "Scout muestra la temporada de cada jugador sin esperar al compañero más lento.",
      "Si falta un historial, Scout conserva los resultados y evita repetir consultas de jugadores completos.",
    ],
    highlightsEn: [
      "Home returns after a game and lets you reopen a manual draft without losing your picks.",
      "The sidebar stops highlighting Home during a manual draft.",
      "Champ select details stay open while the game loads.",
      "Scout shows each player's season without waiting for the slowest teammate.",
      "If a history is missing, Scout keeps results and avoids repeat requests for completed players.",
    ],
  },
  {
    version: "0.6.26",
    date: "2026-12-17",
    highlights: [
      "En selección, cada jugador aparece en cuanto llegan sus datos, aunque el otro equipo tarde.",
      "Ambas vistas indican si la muestra de SoloQ es de temporada o reciente y cuántas partidas incluye.",
      "Puedes distinguir los datos pendientes, los que faltan y los conservados tras un reintento.",
      "Si falla una actualización, verás un aviso y podrás reintentarlo.",
      "Ajustes muestra el único canal disponible, Estable.",
    ],
    highlightsEn: [
      "Champ select shows each player as their data arrives, even if the other team is slow.",
      "Both views show whether solo queue stats cover the season or recent games, plus the sample size.",
      "You can tell when data is pending, unavailable or kept from an earlier attempt.",
      "If an update fails, an alert lets you retry.",
      "Settings shows the only available update channel, Stable.",
    ],
  },
  {
    version: "0.6.25",
    date: "2026-12-16",
    highlights: [
      "🏆 SoloQ en la selección más fiable: a quien op.gg no da temporada se le completa con sus partidas de SoloQ de Riot, y un reintento ya no borra el rango ni los campeones que ya se veían",
      "🙈 Tú nunca cuentas como jugador oculto, y nunca se busca a un compañero que el juego oculta",
      "🎖️ En partida se distingue un rango desconocido de un jugador sin clasificar",
      "👥 Modo equipo: los perfiles que faltan se vuelven a pedir",
      "🤖 Las acciones automáticas de la selección esperan a que aceptes las condiciones, y el coach descarta respuestas viejas",
      "🧹 Borrar el historial borra también las partidas guardadas",
    ],
    highlightsEn: [
      "🏆 More reliable solo queue in champ select: players with no op.gg season get their Riot solo queue games filled in, and a retry no longer wipes the rank or champions already shown",
      "🙈 You never count as a hidden player, and a teammate the game hides is never looked up",
      "🎖️ In game, an unknown rank is told apart from an unranked player",
      "👥 Team mode: missing profiles are asked for again",
      "🤖 Champ select automation waits until you accept the terms, and the coach drops stale answers",
      "🧹 Clearing your history also clears the saved games",
    ],
  },
  {
    version: "0.6.24",
    date: "2026-12-13",
    highlights: [
      "🏆 SoloQ en la selección: los 3 campeones más jugados de la temporada (partidas y % de victorias) de quien juega casi solo SoloQ; a los que juegan Flex o 5s se les completa con sus últimas partidas de SoloQ",
      "🔁 Si el cliente va lento al empezar la selección, se reintenta y ya no se queda un equipo entero sin SoloQ ni baneos",
      "💡 Los consejos contra tu rival de línea también en la pestaña En partida",
    ],
    highlightsEn: [
      "🏆 Solo queue in champ select: the season's 3 most played champions (games and win rate) for players who mostly play solo queue; Flex or 5s players get their latest solo queue games filled in",
      "🔁 A slow client at the start of champ select is retried, so a whole team no longer misses solo queue picks and bans",
      "💡 The tips against your lane opponent also in the In game tab",
    ],
  },
  {
    version: "0.6.23",
    date: "2026-12-13",
    highlights: [
      "🛡️ Blind picks seguros en Selección: campeones de tu línea elegidos 1,25 % o más, con más de 51,7 % de victorias y sin counters por debajo del 43 %; cuando un aliado elige, suben los que mejor van con él",
      "📊 La tier list de op.gg usa el % exacto de victorias y de elección, no el redondeado",
      "🔨 La pestaña Build se abre aunque aún no hayas bloqueado campeón, y En partida usa tu rol de la selección si el juego no lo da",
      "🏟️ Las partidas de Arena guardadas como cola 1750 ya cuentan como Arena",
      "🔁 Las partidas rehechas (menos de 5 minutos) ya no cuentan como derrotas en tus peores enfrentamientos",
    ],
    highlightsEn: [
      "🛡️ Safe blind picks in Selection: champions of your lane picked 1.25%+ with over 51.7% wins and no counter under 43%; once an ally picks, the ones that do best with them go first",
      "📊 The op.gg tier list uses exact win and pick rates, not rounded ones",
      "🔨 The Build tab opens before you lock a champion, and In game uses your champ select role when the game gives none",
      "🏟️ Arena games saved as queue 1750 now count as Arena",
      "🔁 Remade games (under 5 minutes) no longer count as losses in your worst matchups",
    ],
  },
  {
    version: "0.6.22",
    date: "2026-12-13",
    highlights: [
      "🗂️ La vista detallada (Selección, Build, En partida) sale por defecto; la sencilla se activa en Preferencias > Interfaz",
      "🧑‍🤝‍🧑 Cola de 5 y Flex: para los mains de SoloQ de cada jugador se buscan hasta 100 partidas atrás, no solo las últimas 20",
      "🧭 Sion jungla ya no pasa a TOP mientras carga la partida, y las runas solo se cambian en la selección",
      "📝 Una sola partida guardada por draft, y solo cuando ya hay sugerencias",
      "🏆 Fuera de temporada, la app ya no pide partidas profesionales en cada arranque",
    ],
    highlightsEn: [
      "🗂️ The detailed view (Selection, Build, In game) is now the default; turn on the simple view in Preferences > Interface",
      "🧑‍🤝‍🧑 5-player queue and Flex: each player's solo queue mains look up to 100 games back, not only the last 20",
      "🧭 Sion jungle no longer turns TOP while the game loads, and runes are only changed in champ select",
      "📝 One saved game per draft, and only once suggestions are ready",
      "🏆 In the off-season the app no longer asks for pro games on every start",
    ],
  },
  {
    version: "0.6.21",
    date: "2026-12-08",
    highlights: [
      "🧭 Si juegas un campeón fuera de su rol (Sion jungla), la app respeta tu rol: runas correctas y ya no se cuelga en partida",
      "👥 Modo equipo: el estilo propuesto sale de lo que más jugáis cada uno, no siempre \"engage\", y los huecos solo se ofrecen a quien juega ese rol",
      "📊 Adherencia al consejo: cuenta como seguido cualquiera de los tres campeones que te sugería, no solo el primero",
      "🌐 La pantalla de error, \"Sin clasificar\" y el aviso del overlay salen en el idioma de la app",
    ],
    highlightsEn: [
      "🧭 Playing a champion off-role (Sion jungle), the app keeps your role: right runes and no more crash in game",
      "👥 Team mode: the proposed style comes from what each of you plays most, not always \"engage\", and gaps only go to whoever plays that role",
      "📊 Advice adherence: any of the three suggested champions counts as followed, not only the first",
      "🌐 The crash screen, \"Unranked\" and the overlay warning follow the app language",
    ],
  },
  {
    version: "0.6.20",
    date: "2026-12-07",
    highlights: [
      "🔁 Si os cambiáis campeones en la selección, la app guarda una sola partida con el campeón que juegas de verdad",
      "👥 La app apunta si salió el modo equipo y qué estilo propuso, para revisar cómo os fue",
      "🐉 Jugando jungla, el consejo de dragones perdidos ya no te dice que te coordines con el jungla",
    ],
    highlightsEn: [
      "🔁 If you trade champions in champ select, the app saves one game with the champion you actually play",
      "👥 The app notes whether team mode showed and which style it proposed, to check how it went",
      "🐉 As a jungler, the lost dragons tip no longer tells you to coordinate with your jungler",
    ],
  },
  {
    version: "0.6.19",
    date: "2026-12-07",
    highlights: [
      "🗂️ Vista detallada nueva en tres pestañas: Selección, Build y En partida",
      "🧑‍🤝‍🧑 Selección: la SoloQ de cada jugador con sus campeones, qué elegir y banear, y el plan de la partida en palabras",
      "🛠️ Build pensada contra su equipo: te dice qué runa u objeto cambia y por qué, y un botón pone runas y hechizos",
      "⚔️ Contra tu rival: quién le gana, quién te gana a ti y cuándo es fuerte cada uno",
      "🎮 En partida: qué hacer ahora, objetivos, qué comprar con tu oro, cómo va cada línea y qué rival va por delante",
      "🤖 Coach IA: sabe en qué cola jugaste cada partida y con qué equipos, y no se inventa datos",
      "💬 Draft en palabras: estado, huecos libres y plan de composición en español llano",
    ],
    highlightsEn: [
      "🗂️ New detailed view in three tabs: Selection, Build and In game",
      "🧑‍🤝‍🧑 Selection: each player's SoloQ with their champions, what to pick and ban, and the game plan in words",
      "🛠️ Build made against their team: it says which rune or item changes and why, and one button sets runes and spells",
      "⚔️ Against your opponent: who beats them, who beats you and when each one is strong",
      "🎮 In game: what to do now, objectives, what to buy with your gold, how each lane is going and which enemy is ahead",
      "🤖 AI coach: knows which queue each game was and the teams in it, and makes nothing up",
      "💬 Draft in words: status, open slots and team plan in plain language",
    ],
  },
  {
    version: "0.6.18",
    date: "2026-12-01",
    highlights: [
      "✨ Aspecto nuevo en toda la app: menú a la izquierda, paneles con luz y pantallas viejas puestas al día",
      "🏠 Inicio y Perfil rehechos: tarjeta de rango con arte, historial de PL, partidas con nota de 0 a 10 y el Historial dentro de Perfil",
      "📈 Tendencias, Plan de 7 días y Buscar jugador más claros: el plan va por días y puedes marcar los que hagas",
      "🎮 Partida y post-partida: marcador completo, quién mató a quién, rango de cada jugador y barra de objetivos",
      "⚡ Cuándo es fuerte cada campeón: los 173, y las barras vuelven a verse",
    ],
    highlightsEn: [
      "✨ New look across the app: sidebar menu, lit panels and older screens brought up to date",
      "🏠 Home and Profile redone: rank card with art, LP history, games graded 0 to 10 and the history inside Profile",
      "📈 Trends, 7-day plan and player search clearer: the plan goes day by day and you can tick the days you do",
      "🎮 In game and after the game: full scoreboard, who killed who, every player's rank and an objectives bar",
      "⚡ When each champion is strong: all 173, and the bars show again",
    ],
  },
  {
    version: "0.6.17",
    date: "2026-11-30",
    highlights: [
      "🌐 Habilidades, runas y hechizos salen en español (antes salían en inglés): Destello, Conquistador, Orbe del engaño",
      "🛡️ La app reconoce los objetos de esta temporada que compra el rival (Kaenic Rookern, Unending Despair, Blade of the Ruined King…) para aconsejarte penetración o heridas graves",
      "📊 Tier list: los campeones que pierden más de lo que ganan ya no salen en A; y si ves la lista guardada, te dice de hace cuánto es",
      "🧭 Vuelve el orden de habilidades en todas las builds",
    ],
    highlightsEn: [
      "🌐 Abilities, runes and summoner spells now follow the app language",
      "🛡️ The app knows this season's items the enemy buys (Kaenic Rookern, Unending Despair, Blade of the Ruined King…) to suggest penetration or grievous wounds",
      "📊 Tier list: champions that lose more than they win are no longer in A; and when you see the saved list, it says how old it is",
      "🧭 The skill order is back in every build",
    ],
  },
  {
    version: "0.6.16",
    date: "2026-11-30",
    highlights: [
      "🛒 Las builds que se meten en el juego ya no traen huecos vacíos en \"Finales\"",
      "🪟 Con la app a media pantalla, Selección y En partida siguen en columnas: \"Elige\" se ve sin bajar",
      "📊 Si op.gg falla, la tier list usa la última buena que cargó (hasta 3 semanas), no una vieja",
      "🧹 Fuera de la lista los objetos que Riot quitó del juego",
    ],
    highlightsEn: [
      "🛒 Item sets sent to the game no longer have blank slots in \"Finales\"",
      "🪟 With the app on half the screen, Champ select and In game stay in columns: \"Pick\" shows without scrolling",
      "📊 If op.gg fails, the tier list uses the last one that loaded (up to 3 weeks), not an old one",
      "🧹 Items Riot removed from the game are gone from the list",
    ],
  },
  {
    version: "0.6.15",
    date: "2026-11-30",
    highlights: [
      "🔢 Los porcentajes se leen de un vistazo: 52% en vez de \"52 de cada 100\"",
      "🛒 En partida, \"Lo siguiente\" ya no sale vacío: si no hay nada especial que comprar, te lo dice",
    ],
    highlightsEn: [
      "🔢 Percentages read at a glance: 52% instead of \"52 out of 100\"",
      "🛒 In game, \"Next up\" is never an empty box: if there is nothing special to buy, it says so",
    ],
  },
  {
    version: "0.6.14",
    date: "2026-11-30",
    highlights: [
      "🧭 Pantallas más ordenadas: arriba ves si estás en Inicio, Selección o En partida",
      "🎯 Selección: equipos a la izquierda (toca a tu rival de línea), qué elegir en el centro, bans y probabilidad de ganar a la derecha",
      "🐉 En partida: lo que hay que hacer ahora en grande y al lado todos los objetivos (dragón o Ancestral, larvas, Heraldo y Barón)",
      "📂 Lo demás (plan de partida, build contra tu rival) queda plegado en \"Más detalle\"",
    ],
    highlightsEn: [
      "🧭 Tidier screens: the top bar shows whether you are at Home, Champ select or In game",
      "🎯 Champ select: teams on the left (tap your lane opponent), what to pick in the middle, bans and win chance on the right",
      "🐉 In game: what to do now in big letters, with every objective next to it (dragon or Elder, Voidgrubs, Herald and Baron)",
      "📂 The rest (game plan, build vs your lane opponent) folds into \"More detail\"",
    ],
  },
  {
    version: "0.6.13",
    date: "2026-11-30",
    highlights: [
      "🐉 Relojes de objetivos con el mapa de 2026: larvas 8:00, Heraldo 15:00, Barón 20:00 y sin Atakhan",
      "⏱️ El reloj del dragón y del Barón ya no desaparece cuando salen: pone \"ya\" hasta que alguien los mata",
      "🔥 El contador de dragones de cada equipo ya no suma el Ancestral (avisos de alma bien)",
      "⚡ Partida rápida con sus reglas: Barón a los 12, dos dragones y Ancestral a los 15",
    ],
    highlightsEn: [
      "🐉 Objective timers follow the 2026 map: Voidgrubs 8:00, Herald 15:00, Baron 20:00 and no Atakhan",
      "⏱️ The dragon and Baron timers no longer vanish when they spawn: they read \"now\" until someone kills them",
      "🔥 Each team's dragon count no longer includes the Elder (Soul alerts are right)",
      "⚡ Swiftplay rules: Baron at 12, two drakes and Elder at 15",
    ],
  },
  {
    version: "0.6.12",
    date: "2026-11-30",
    highlights: [
      "🪟 La ventana sale al momento al empezar la selección aunque lleve horas escondida (antes podía tardar hasta un minuto)",
    ],
    highlightsEn: [
      "🪟 The window comes up right away when champ select starts, even after hours hidden (it could take up to a minute before)",
    ],
  },
  {
    version: "0.6.11",
    date: "2026-11-30",
    highlights: [
      "🪟 Si la app está escondida junto al reloj o minimizada, sale sola al empezar la selección de campeones (si la cierras, no vuelve hasta la siguiente)",
      "⚙️ ¿Quieres que se abra al encender el PC? Ajustes > Preferencias > \"Iniciar con Windows\"; quien instala de cero lo tiene marcado en la primera pantalla",
    ],
    highlightsEn: [
      "🪟 If the app is hidden by the clock or minimized, it comes up by itself when champ select starts (close it and it stays closed until the next one)",
      "⚙️ Want it to open when the PC starts? Settings > Preferences > \"Start with Windows\"; new installs get it ticked on the first screen",
    ],
  },
  {
    version: "0.6.10",
    date: "2026-11-30",
    highlights: [
      "🧭 Modo equipo sin botones: la app lee a qué vais (Engage, Poke…) con los campeones de tu equipo y cambia sola si el draft va por otro lado",
      "📋 Te dice qué hacer con ese estilo y qué le falta al equipo: \"Os falta alguien que aguante golpes\"",
      "🚫 2.ª fase de bans (Ranked 5s y Clash): si tu rival de línea ya eligió, banea lo más fuerte de las posiciones que le faltan al rival",
      "🔔 \"Te toca banear / elegir\" avisa cuando de verdad empieza tu turno, no todos a la vez al principio",
      "🏆 Las partidas de Ranked 5s y Modo rápido salen en el Historial; Ranked 5s cuenta como clasificatoria en \"Mis campeones\"",
    ],
    highlightsEn: [
      "🧭 Team mode with no buttons: the app reads what you are going for (Engage, Poke…) from your team's champions and follows the draft if it goes another way",
      "📋 It says what to do with that style and what the team still needs: \"You still need someone who soaks up damage\"",
      "🚫 Second ban phase (Ranked 5s and Clash): once your lane rival picked, ban the strongest of the positions the enemy still needs",
      "🔔 \"Your turn to ban / pick\" fires when your turn really starts, not all at once at the beginning",
      "🏆 Ranked 5s and Swiftplay games show in History; Ranked 5s counts as ranked in \"My champions\"",
    ],
  },
  {
    version: "0.6.9",
    date: "2026-11-24",
    highlights: [
      "🎓 Coach medido con partidas reales de Oro y Máster en todas las posiciones: un aviso solo se queda si quien lo recibe pierde más que el resto",
      "🌾 Objetivos de farmeo y visión según lo que hace de verdad tu rango; \"Buen farm\" sale a la mitad de los jugadores, no a casi todos",
      "🏹 ADC: oro y daño por minuto en vez del % del equipo (que baja cuando ganas), y sin aviso por 2 muertes tempranas",
      "📋 Menos avisos que no dicen nada: participación baja en jungla y mid, trinket sin cambiar en ADC y jungla y first blood en contra pasan a notas",
      "📊 \"Comparado con tu rango\" (Tendencias) usa medias medidas en vez de cifras a ojo",
    ],
    highlightsEn: [
      "🎓 Coach measured on real Gold and Master games in every position: a warning stays only if those who get it lose more than the rest",
      "🌾 Farm and vision targets follow what your rank really does; \"Good farm\" goes to half the players, not almost all",
      "🏹 ADC: gold and damage a minute instead of the team share (which drops when you win), and no warning for 2 early deaths",
      "📋 Fewer warnings that tell you nothing: low participation in jungle and mid, never-swapped trinket in ADC and jungle, and first blood against become notes",
      "📊 \"Compared with your rank\" (Trends) uses measured medians instead of hand-picked numbers",
    ],
  },
  {
    version: "0.6.8",
    date: "2026-11-24",
    highlights: [
      "⚔️ Cuando tu rival de línea elige, cada pick te dice cómo va contra él: \"contra Darius ganas 54 de cada 100\" o \"⚠ contra Darius cuesta\"",
      "👥 Modo equipo: con el rival de tu línea ya elegido, salen primero los campeones que encajan con vuestro estilo y además le ganan",
    ],
    highlightsEn: [
      "⚔️ Once your lane rival picks, each pick tells you how it does against them: \"vs Darius you win 54 of 100\" or \"⚠ vs Darius it is hard\"",
      "👥 Team mode: once your lane rival picked, the champions that fit your style and beat them come first",
    ],
  },
  {
    version: "0.6.7",
    date: "2026-11-24",
    highlights: [
      "👥 Modo equipo: si estáis 5 en la sala (Flex, Clash, Reclutamiento o personalizada), elegid un estilo (Engage, Poke, Proteger al carry, Pick o Split) y salen primero los campeones que encajan. La app os sugiere uno con ★",
      "🏠 Inicio: en partidas de jungla, los 3 puntos más importantes del coach en vez de un consejo general",
      "🔊 El aviso de rivales peligrosos (racha, one-trick) ahora suena también en la vista sencilla",
      "👁️ Trinket según tu rol: support cuando tu objeto ya pone wards, jungla en la 1.ª o 2.ª vuelta a base, ADC al nivel 9. Fiddlesticks ya no recibe el aviso",
      "📅 El plan de 7 días se abre en el de esta semana y avisa si no se pudo guardar",
      "🗣️ La IA ya no habla de \"vos\", y un aviso de voz cortado por otro no se repite con la voz de Windows",
    ],
    highlightsEn: [
      "👥 Team mode: with five of you in the lobby (Flex, Clash, normal draft or custom), pick a style (Engage, Poke, Protect the carry, Pick or Split) and the champions that fit come first. The app suggests one with ★",
      "🏠 Home: for jungle games, the coach’s 3 key points instead of a general tip",
      "🔊 The dangerous-rival alert (streak, one-trick) now also plays in the simple view",
      "👁️ Trinket by role: support once your item places wards, jungle on the 1st or 2nd trip to base, ADC at level 9. Fiddlesticks no longer gets the reminder",
      "📅 The 7-day plan opens on this week’s plan and warns if it could not be saved",
      "🗣️ A voice line cut off by another is no longer repeated with the Windows voice",
    ],
  },
  {
    version: "0.6.6",
    date: "2026-11-23",
    highlights: [
      "🧭 Coach: mira dónde jugaste de verdad (si cambiaste de línea, tu rival real) y te dice si ganaste, empataste o perdiste tu línea en el minuto 14",
      "🔎 Si pierdes, el coach te dice por dónde se escapó la partida, con números y sin culpar a nadie",
      "⚔️ Muertes en peleas de equipo contadas aparte, y aviso si entrasteis a pelear con menos gente: no hace falta seguir cada pelea, a veces toca rotar",
      "🛡️ Ya no te dice que compres armadura o resistencia mágica si ya la llevas",
      "🧩 Runas completas (las 9) y objetos del 4.º al 6.º en el plan contra tu rival",
      "👁️ Top y mid: nota suave del trinket después de la partida",
      "🌍 Avisos que salían solo en español, ahora también en inglés",
    ],
    highlightsEn: [
      "🧭 Coach: sees where you really played (lane swaps, your real opponent) and tells you if you won, tied or lost your lane at minute 14",
      "🔎 When you lose, the coach tells you where the game slipped away, with numbers and no blame",
      "⚔️ Team-fight deaths counted apart, and a note when you fought outnumbered: you don’t have to follow every fight, sometimes it’s time to rotate",
      "🛡️ No more “buy armor / magic resist” when you already have it",
      "🧩 Full rune pages (all 9) and 4th to 6th items in the plan against your opponent",
      "👁️ Top and mid: a gentle trinket note after the game",
      "🌍 Alerts that only came in Spanish now come in English too",
    ],
  },
  {
    // 0.6.4 was built only (superseded by 0.6.5): users go 0.6.3 → 0.6.5.
    version: "0.6.5",
    date: "2026-11-23",
    highlights: [
      "🗣️ Voces naturales en español e inglés (Dave y Joe), que se descargan una vez; puedes elegir otra en Preferencias y probarla",
      "👁️ Aviso del trinket: en el minuto 15 el coach te dice por voz que cambies a la Lente del oráculo (support y jungla) o al azul (ADC, desde nivel 9)",
      "📋 Coach de después de la partida: te dice si no cambiaste el trinket, y ahora todo en español e inglés",
      "📈 Tendencias en español e inglés, y el aviso de tu fallo principal con palabras en vez de códigos",
      "🗓️ Planes de 7 días anteriores: ya se pueden abrir enteros",
      "🔒 Tus claves guardadas por versiones antiguas se cifran solas",
      "📊 Opcional: si marcas la casilla, nos llegan los fallos y qué funciones se usan, sin nada personal",
    ],
    highlightsEn: [
      "🗣️ Natural voices in Spanish and English (Dave and Joe), downloaded once; pick another in Preferences and try it",
      "👁️ Trinket reminder: at minute 15 the coach tells you out loud to swap to Oracle Lens (support and jungle) or the blue one (ADC, from level 9)",
      "📋 Post-game coach: tells you if you never swapped your trinket, and now all of it in Spanish and English",
      "📈 Trends in Spanish and English, and your main weak spot named in words instead of codes",
      "🗓️ Past 7-day plans: you can now open them in full",
      "🔒 Keys saved by older versions are encrypted automatically",
      "📊 Optional: if you tick the box, we get errors and which features are used, nothing personal",
    ],
  },
  {
    // 0.6.0–0.6.2 were built but never offered by the updater: users go
    // 0.5.9 → 0.6.3.
    version: "0.6.3",
    date: "2026-11-18",
    highlights: [
      "🏆 Mis campeones (menú Mi juego): todas tus clasificatorias de la temporada, con % de victorias, KDA, súbditos, oro y visión, y cada campeón contra cada rival (Clash aparte)",
      "👥 Tu cuenta se detecta sola: si entras con una smurf, la app cambia a ella y sus partidas no se mezclan con la main",
      "⚙️ Ajustes más simples: idioma, actualizaciones y tu cuenta. Todo lo demás lo hace la app sola",
      "🚫 Baneos de tu línea: si vas a la jungla ya no te propone banear a un main de otra línea",
      "📊 Tu ELO en la portada: liga, división y LP, tus últimas 10 clasificatorias y tu temporada en Solo/Dúo con % de victorias",
      "💬 Botón «Sugerencia / Error» arriba: nos llega de verdad y te avisa si falla",
      "🧠 Coach IA: habla del tema que más pesó en tu partida y no te dice «te costó la partida» cuando ganas",
      "🛒 Objetos: nombres en tu idioma y fuera los que ya no existen en el juego",
      "📡 Si op.gg o la IA se caen, te lo dice claro en vez de fallar callado",
    ],
  },
  {
    version: "0.5.9",
    date: "2026-11-17",
    highlights: [
      "🧠 Coach IA: consejos según tu posición (al jungla le habla de jungla), solo con datos de tu partida y respuestas más estables",
      "⚡ Coach IA: si un modelo está saturado, prueba con otro en vez de fallar",
      "🏅 Tier list: ningún S que pierda, en ninguna lista ni rango",
      "🔒 Más seguro: la IA compartida solo responde a lo que usa la app",
      "🧹 Más ligera: unas 1000 líneas sin uso fuera y memoria de la IA con tope",
    ],
  },
  {
    version: "0.5.8",
    date: "2026-11-17",
    highlights: [
      "🏅 Tier list más fiable: para ser S hay que ganar de verdad, no solo ser popular (Lee Sin deja de ser S en Challenger)",
      "🌲 Cho'Gath y Qiyana en la jungla vuelven a salir en la lista y en las recomendaciones",
      "📈 Tendencias en palabras claras («X cuando ganas · Y cuando pierdes») y ya no se sale de la ventana",
      "🛠️ Builds: primero la más jugada, no una de 2 partidas con «100 %»",
      "🌍 Ajustes: icono propio para «mejores jugadores» y textos sin jerga",
      "🧪 Más fiable por dentro: pruebas nuevas que ya han cazado un fallo",
    ],
  },
  {
    version: "0.5.7",
    date: "2026-11-17",
    highlights: [
      "📊 La lista de mejores campeones vuelve a ir por rango: elige el tuyo y verás la de tu nivel, con datos de op.gg",
      "🏅 Notas más claras: unas 5 S por posición en vez de media lista, y aviso de «pocos datos» cuando hay pocas partidas",
      "🎯 Al elegir campeón manda la partida: entre los que juegas, gana el que mejor encaja contra lo que tienen enfrente",
      "🧠 Lee al equipo enemigo: si se lanzan, si castigan de lejos, si llevan asesinos; y el daño de tu propio equipo",
      "✨ «Mejor para esta partida»: si hay un campeón claramente mejor que no juegas, te lo enseña aparte",
      "🕰️ Un campeón que dejaste hace meses ya no sale el primero solo por tu maestría",
    ],
  },
  {
    version: "0.5.6",
    date: "2026-11-17",
    highlights: [
      "🔔 La app avisa de versiones nuevas aunque la tengas abierta: mira cada 30 minutos",
      "🏆 «Actualizar con los mejores jugadores»: baja las partidas de los 100 mejores de Corea y de Europa, solo clasificatorias, en unos 25 minutos",
      "⏳ Las descargas largas siguen aunque cierres Ajustes: abajo ves por dónde van y avisan al terminar",
      "✨ Al terminar una descarga, los datos nuevos entran solos: ya no hay que recargar la app",
      "🛑 Ya no se pueden lanzar dos descargas a la vez por error",
    ],
  },
  {
    version: "0.5.5",
    date: "2026-11-16",
    highlights: [
      "🏆 Los datos de profesionales vienen ahora de la fuente oficial de Riot (GRID): más completos y al día",
      "🪪 Recién instalada ya funciona todo: reconoce tu cuenta sola desde el LoL abierto, sin pasar por ajustes",
      "🎓 El entrenador tras la partida, la partida en vivo y la info de rivales ya no piden «configura tu Riot ID»",
      "🤖 La IA viene activada de serie",
      "🌍 Buscar jugadores usa la región de tu LoL, no siempre Europa Oeste",
      "💬 Errores y textos más claros: un solo aviso si el servidor falla, sin códigos raros",
      "🧩 Modo sencillo: «faltan X elecciones» cuenta bien, el tablero se limpia al acabar y todo sale en español",
    ],
  },
  {
    version: "0.5.4",
    date: "2026-11-13",
    highlights: [
      "📊 Tier list: ya no aparenta cambiar por rango cuando no hay datos por rango; lo dice claro",
      "🧹 Fuera un contador en inglés que no servía para nada",
    ],
  },
  {
    version: "0.5.3",
    date: "2026-11-12",
    highlights: [
      "🪪 Tu Riot ID se encuentra aunque tenga letras raras (Ð, Λ, Σ…)",
      "✍️ Puedes escribir «Nombre#TAG» de una vez o poner «#» en la etiqueta: lo entiende igual",
      "🔑 Ya no parece que tengas que conseguir una clave de Riot: no hace falta",
      "🕵️ El aviso «su rival juega mucho este campeón» ya funciona para todos",
      "💬 Mensajes de error más claros cuando algo falla con Riot",
    ],
  },
  {
    version: "0.5.2",
    date: "2026-11-12",
    highlights: [
      "🎯 Ya salen los counters: «bueno contra sus campeones» y «rival difícil en tu línea»",
      "📈 Selección: tus opciones de ganar, qué le falta a tu equipo y aviso si un rival juega mucho su campeón",
      "🧩 Prepara: runas, hechizos y qué habilidad subir, con un botón para ponerlos en el juego",
      "🗺️ «Cómo ganáis»: el plan de la partida en dos frases sencillas",
      "👆 Toca a un enemigo para decir que es tu rival de línea",
      "💰 En partida: cómo va cada línea en oro",
      "🔧 Los iconos de runas se recuperan solos si fallan al abrir la app",
    ],
  },
  {
    version: "0.5.1",
    date: "2026-11-12",
    highlights: [
      "💬 El coach explica con detalle pero fácil: el porqué de cada cosa, sin cuentas ni símbolos raros",
      "📝 Las respuestas de la IA se ven bien: negritas y listas, sin asteriscos",
      "⚙️ Configuración con textos sencillos, sin jerga técnica",
      "🧭 Ya no confunde la posición de una partida (p. ej. Ahri en medio contada como top)",
      "🏠 El inicio muestra tus partidas en cuanto se descargan",
      "🛠️ Corregida una errata en el instalador",
    ],
  },
  {
    version: "0.5.0",
    date: "2026-11-12",
    highlights: [
      "🧭 Pantalla sencilla nueva: qué banear, qué elegir y qué comprar, sin jerga",
      "🎮 En partida: qué hacer ahora, qué comprar y con qué rivales tener cuidado",
      "🏠 Inicio: resumen de tu última partida y una cosa para mejorar",
      "🛒 Plan de compra por tu rival de línea y por todo el equipo enemigo",
      "🕵️ Análisis de rivales también en clasificatorias, desde la pantalla de carga",
      "🔎 El buscador encuentra nombres con letras raras (Ð, Λ, Σ…)",
      "🔧 Más de 60 arreglos en consejos, runas, objetos y datos",
    ],
  },
  {
    version: "0.3.0",
    date: "2026-05-21",
    highlights: [
      "🛡️ Backups automáticos rotatorios (5 días) antes de cada arranque",
      "🔁 Reintentos exponenciales en fetches críticos (op.gg, dpm.lol, DDragon)",
      "🎯 Overlay anclado a ventana LoL + Win32 topmost re-asserted (parity Mobalytics)",
      "📊 Diagnóstico paralelo + reporte copiable para soporte",
      "✅ Detección modo ventana LoL + aviso si fullscreen-exclusive",
      "🔐 Aviso legal versionado + opt-in telemetría (GDPR)",
      "📥 Backup/restore manual SQLite + auto-restart 1-click",
      "🪟 Auto-start con Windows + system tray",
    ],
  },
];

/** Find the changelog entry for a given version. Returns null when no
 * curated entry exists yet (recent build, no notes prepared). */
export function getChangelogFor(version: string): ChangelogEntry | null {
  return CHANGELOG.find((e) => e.version === version) ?? null;
}
