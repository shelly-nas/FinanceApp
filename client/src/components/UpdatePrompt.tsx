import React, { useEffect, useState } from 'react';
import { Alert, Button, Snackbar } from '@mui/material';
import { reloadApp, watchForNewBuild } from '@/utils/newBuild';

/**
 * "A new version is available" with an Update button, once a newer build is
 * deployed. Asked rather than done: a reload in the middle of an edit would
 * throw away what was being typed.
 */
const UpdatePrompt: React.FC = () => {
  const [available, setAvailable] = useState(false);

  useEffect(() => watchForNewBuild(() => setAvailable(true)), []);

  return (
    <Snackbar open={available} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
      <Alert
        severity="info"
        variant="filled"
        action={
          <Button color="inherit" size="small" onClick={reloadApp}>
            Update
          </Button>
        }
      >
        A new version is available
      </Alert>
    </Snackbar>
  );
};

export default UpdatePrompt;
