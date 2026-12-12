chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
  .catch(error => console.warn('Could not configure the companion side panel:', error.message));
