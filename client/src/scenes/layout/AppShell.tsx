import React, { useState } from 'react';
import { Box, IconButton, SwipeableDrawer, Tooltip, useMediaQuery, useTheme } from '@mui/material';
import MenuIcon from '@mui/icons-material/MenuRounded';
import Sidebar, { Brand } from '@/scenes/layout/Sidebar';
import ImportDialogs from '@/scenes/layout/ImportDialogs';
import { runningOnIOS } from '@/utils/platform';

const SIDEBAR_WIDTH = 264;
// Strip along the left edge where a swipe to the right opens the menu.
const SWIPE_AREA_WIDTH = 24;
export const TOPBAR_HEIGHT = 56;

/**
 * Sidebar beside the content from `md` up, pinned while the page scrolls.
 * Below that a top bar with the name and a menu button, which opens the same
 * sidebar in a drawer - so on a phone the page starts right under the bar
 * instead of under the whole navigation. The drawer also follows the finger:
 * swipe right from the left edge to open it, swipe left to close it.
 */
const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true });
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default' }}>
      {desktop ? (
        <Box
          sx={{
            width: SIDEBAR_WIDTH,
            flex: 'none',
            bgcolor: 'background.paper',
            borderRight: 1,
            borderColor: 'divider',
            position: 'sticky',
            top: 0,
            height: '100vh',
            // The sidebar lays out its own scrolling: the navigation stays,
            // the filter below it scrolls.
            overflow: 'hidden',
          }}
        >
          <Sidebar showFilters />
        </Box>
      ) : (
        <>
          <Box
            component="header"
            sx={{
              position: 'fixed',
              insetInline: 0,
              top: 0,
              zIndex: theme.zIndex.appBar,
              height: TOPBAR_HEIGHT,
              px: 2,
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              bgcolor: 'background.paper',
              borderBottom: 1,
              borderColor: 'divider',
            }}
          >
            <Tooltip title="Menu">
              <IconButton aria-label="Open menu" onClick={() => setMenuOpen(true)} sx={{ width: 44, height: 44 }}>
                <MenuIcon />
              </IconButton>
            </Tooltip>
            <Brand />
          </Box>
          <SwipeableDrawer
            open={menuOpen}
            onOpen={() => setMenuOpen(true)}
            onClose={() => setMenuOpen(false)}
            swipeAreaWidth={SWIPE_AREA_WIDTH}
            disableBackdropTransition={runningOnIOS}
            disableDiscovery={runningOnIOS}
            PaperProps={{ sx: { width: SIDEBAR_WIDTH + 32, maxWidth: '85vw', backgroundImage: 'none' } }}
          >
            <Sidebar onNavigate={() => setMenuOpen(false)} />
          </SwipeableDrawer>
        </>
      )}

      <Box
        component="main"
        sx={{
          flex: 1,
          minWidth: 0,
          // Slim page margins: the cards carry their own padding.
          px: { xs: 3, sm: 4, md: 6 },
          pt: { xs: `${TOPBAR_HEIGHT + 16}px`, md: 6 },
          pb: { xs: 4, md: 6 },
        }}
      >
        <Box sx={{ maxWidth: 1600, mx: 'auto' }}>{children}</Box>
      </Box>
      <ImportDialogs />
    </Box>
  );
};

export default AppShell;
