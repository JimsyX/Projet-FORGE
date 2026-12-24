import { deviceStore } from '@eco/engine';
import { WebAppShelf, type Kept, type WebApp } from '@eco/web-app';

/** Les jeux web des projets de Forge (15-1), et ce qu'ils gardent : sur l'appareil, sous le numéro du projet. */
export const WEB_GAMES_DB = 'eco-forge-web';
export const WEB_SAVES_DB = 'eco-forge-web-saves';

let shelf: WebAppShelf | undefined;
export const webGames = (): WebAppShelf => (shelf ??= new WebAppShelf(deviceStore<WebApp>(WEB_GAMES_DB), deviceStore<Kept>(WEB_SAVES_DB)));
