import React from 'react';
import { Box, Button, Drawer } from '@mui/material';

interface Props {
  open: boolean;
  onClose: () => void;
  /** The button at the bottom that closes the sheet, e.g. "Show results". */
  doneLabel: string;
  children: React.ReactNode;
}

/**
 * A sheet that slides up from the bottom of a phone screen, for controls that
 * would otherwise push the content out of view - filters, bulk actions.
 */
const BottomSheet: React.FC<Props> = ({ open, onClose, doneLabel, children }) => (
  <Drawer
    anchor="bottom"
    open={open}
    onClose={onClose}
    PaperProps={{ sx: { borderRadius: '16px 16px 0 0', maxHeight: '85vh', backgroundImage: 'none' } }}
  >
    <Box sx={{ width: 36, height: 4, borderRadius: 999, bgcolor: 'divider', mx: 'auto', mt: 2 }} aria-hidden />
    <Box sx={{ p: 4, pb: 2, overflowY: 'auto' }}>
      {children}
    </Box>
    <Box sx={{ p: 4, pt: 2 }}>
      <Button variant="contained" fullWidth sx={{ height: 44 }} onClick={onClose}>
        {doneLabel}
      </Button>
    </Box>
  </Drawer>
);

export default BottomSheet;
