import React, { useState } from 'react';
import { Button, useMediaQuery, useTheme } from '@mui/material';
import TuneIcon from '@mui/icons-material/Tune';
import BottomSheet from '@/components/BottomSheet';
import FilterPanel from '@/scenes/insights/FilterPanel';
import { useInsightsFilter } from '@/scenes/insights/InsightsFilterContext';
import { activeFilterCount } from '@/scenes/insights/filter';

/**
 * On a phone the filter is not in the sidebar but behind this button, which
 * opens it as a sheet from the bottom. The count says how much is narrowed.
 * Renders nothing on a desktop.
 */
const MobileFilters: React.FC = () => {
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true });
  const { filter } = useInsightsFilter();
  const [open, setOpen] = useState(false);
  if (desktop) return null;

  const count = activeFilterCount(filter);
  return (
    <>
      <Button variant="outlined" startIcon={<TuneIcon />} onClick={() => setOpen(true)}>
        {count > 0 ? `Filters · ${count}` : 'Filters'}
      </Button>
      <BottomSheet open={open} onClose={() => setOpen(false)} doneLabel="Show results">
        <FilterPanel />
      </BottomSheet>
    </>
  );
};

export default MobileFilters;
