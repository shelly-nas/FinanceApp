import React from 'react';
import { Button, CircularProgress, Tooltip } from '@mui/material';
import SyncIcon from '@mui/icons-material/Sync';
import { useRescanTransfersMutation } from '@/api';
import type { ToastMessage } from '@/components/Toast';

interface Props {
  onDone: (toast: ToastMessage) => void;
}

/**
 * Runs the counterparty scan over every transaction. It already runs on
 * import and on every account change; this is for whatever those missed.
 */
const ScanTransfersButton: React.FC<Props> = ({ onDone }) => {
  const [rescanTransfers, { isLoading }] = useRescanTransfersMutation();

  const scan = async () => {
    try {
      const { marked } = await rescanTransfers().unwrap();
      onDone({
        message: marked > 0
          ? `${marked} transaction(s) recognised as transfers to your own accounts`
          : 'No new transfers found',
        severity: 'success',
      });
    } catch {
      onDone({ message: 'Could not scan the transactions.', severity: 'error' });
    }
  };

  return (
    <Tooltip title="Mark every transaction whose counterparty is one of your accounts, or one of their other numbers, as a transfer">
      <Button
        variant="outlined"
        onClick={scan}
        disabled={isLoading}
        startIcon={isLoading ? <CircularProgress size={16} color="inherit" /> : <SyncIcon />}
      >
        Scan for transfers
      </Button>
    </Tooltip>
  );
};

export default ScanTransfersButton;
