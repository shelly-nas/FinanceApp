import React from 'react';
import { Box, Typography } from '@mui/material';

interface Props {
  title: string;
  /** Small line under the title, e.g. the date a figure applies to. */
  subtitle?: React.ReactNode;
  /** Controls for this card, laid out at the right edge. */
  action?: React.ReactNode;
}

/**
 * A card's heading: Heading-sized title with a muted line under it, and the
 * card's own controls at the right. When the card is too narrow for both
 * (a phone), the controls move under the text instead of squeezing it into
 * a narrow column. Whitespace separates it from the content below rather
 * than a rule.
 */
const WidgetHeader: React.FC<Props> = ({ title, subtitle, action }) => (
  <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', columnGap: 4, rowGap: 3, mb: 4 }}>
    <Box sx={{ flex: '1 1 16rem', minWidth: 0 }}>
      <Typography variant="h3" component="h2">{title}</Typography>
      {subtitle && (
        <Typography variant="body2" sx={{ mt: 1 }}>
          {subtitle}
        </Typography>
      )}
    </Box>
    {action && (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flex: '0 1 auto', minWidth: 0, flexWrap: 'wrap' }}>
        {action}
      </Box>
    )}
  </Box>
);

export default WidgetHeader;
