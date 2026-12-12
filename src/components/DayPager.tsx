// Horizontal day pager: swipe left/right to change day. Renders [prev, current,
// next] in a paging ScrollView; when a swipe settles on a neighbour, the day
// changes and the view snaps back to the middle page (pages are keyed by day,
// so the page you swiped to keeps its state and scroll position).
import { useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { addDays } from '../lib/time';
import { t } from '../lib/i18n';

type Props = {
  day: string;
  onDayChange: (day: string) => void;
  renderDay: (day: string) => ReactNode;
  /** Moves `day` by `delta` days (default: calendar days; Mon EDT skips weekends). */
  move?: (day: string, delta: number) => string;
};

export function DayPager({ day, onDayChange, renderDay, move = addDays }: Props) {
  const [width, setWidth] = useState(0);
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const days = [move(day, -1), day, move(day, 1)];

  // Keep the current day on the middle page (before paint, to avoid a flash).
  useLayoutEffect(() => {
    if (width) ref.current?.scrollTo({ x: width, animated: false });
  }, [day, width]);

  const settle = (x: number) => {
    if (!width) return;
    const page = Math.round(x / width);
    if (page === 0) onDayChange(days[0]);
    else if (page === 2) onDayChange(days[2]);
  };

  return (
    <View style={{ flex: 1 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 && (
        <ScrollView
          ref={ref}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          contentOffset={{ x: width, y: 0 }}
          onMomentumScrollEnd={(e) => settle(e.nativeEvent.contentOffset.x)}
          directionalLockEnabled
          accessibilityHint={t('agenda.swipeHint')}
        >
          {days.map((d) => (
            <View key={d} style={{ width }}>
              {renderDay(d)}
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}
