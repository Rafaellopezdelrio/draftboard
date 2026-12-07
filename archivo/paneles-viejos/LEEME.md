# Paneles viejos (guardados)

Paneles de la vista detallada antigua. Se sustituyeron el 07/12/2026 por las pestañas nuevas
(`src/components/detail/`: Selección, Build, En partida).

Están fuera de `src/` a propósito: la app no los carga, no se compilan, no pasan lint y sus
tests no corren. Los `import` relativos ya no apuntan bien; si hace falta recuperar uno,
devolverlo a `src/components/` (con `git mv`) y arreglar sus imports.

- SuggestionPanel, DraftWinrateBadge, CompAnalysis, BanSuggestionsPanel, LobbyScoutPanel
- WinConditionsPanel, TipCarousel, TradeSuggestionPanel, DraftCoachPanel, InGameTimers
