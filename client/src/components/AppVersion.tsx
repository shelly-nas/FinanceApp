import React, { useEffect, useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import { reloadApp } from '@/utils/newBuild';

/**
 * The running version and a Reload button, at the foot of the menu. Opened
 * from the home screen there is no pull-to-refresh and no address bar, so this
 * is the way to load the app afresh - and to see which release is running.
 */
const AppVersion: React.FC = () => {
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${import.meta.env.VITE_BASE_URL ?? '/'}api/health`)
      .then((response) => (response.ok ? response.json() : null))
      .then((health) => setVersion(health?.version ?? null))
      .catch(() => setVersion(null));
  }, []);

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, px: 2, pt: 2 }}>
      <Typography variant="body2" color="text.secondary">
        {version ? `Version ${version}` : 'Version unknown'}
      </Typography>
      <Button size="small" variant="text" startIcon={<RefreshIcon />} onClick={reloadApp}>
        Reload
      </Button>
    </Box>
  );
};

export default AppVersion;
