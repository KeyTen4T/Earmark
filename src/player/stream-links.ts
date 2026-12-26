import { getStreamUrl } from '../debrid';
import { createLinks } from './links';

/** The app's one set of stream links, shared by the player and the screens that know what is played next. */
export const streamLinks = createLinks(getStreamUrl);
