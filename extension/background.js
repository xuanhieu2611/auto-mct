import { BROADCAST_FILTER } from './game/broadcast-filter.mjs';

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
  .catch(error => console.warn('Could not configure the companion side panel:', error.message));

// Chrome injects it on every H5 load once the optional site access is granted. The script reads its own switch.
chrome.scripting.getRegisteredContentScripts({ ids: [BROADCAST_FILTER.id] })
  .then(found => chrome.scripting[found.length ? 'updateContentScripts' : 'registerContentScripts']([BROADCAST_FILTER]))
  .catch(error => console.warn('Could not register the broadcast filter:', error.message));
