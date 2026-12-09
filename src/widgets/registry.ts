// Home-page widgets. To add one: write a component in src/widgets/ and register it here.
// Title and description are functions so they follow the app language.
import type { ComponentType } from 'react';
import type { IconName } from '../components/Icon';
import { BusWidget } from './BusWidget';
import { ExamsWidget } from './ExamsWidget';
import { LibrariesWidget } from './LibrariesWidget';
import { RestaurantsWidget } from './RestaurantsWidget';
import { RoomsWidget } from './RoomsWidget';
import { TodayWidget } from './TodayWidget';
import { t } from '../lib/i18n';

export type WidgetDef = {
  id: string;
  title: () => string;
  description: () => string;
  icon: IconName;
  Component: ComponentType;
};

export const WIDGETS: WidgetDef[] = [
  {
    id: 'today',
    title: () => t('widget.today.title'),
    description: () => t('widget.today.description'),
    icon: 'calendar-2-line',
    Component: TodayWidget,
  },
  {
    id: 'restaurants',
    title: () => t('widget.restaurants.title'),
    description: () => t('widget.restaurants.description'),
    icon: 'restaurant-line',
    Component: RestaurantsWidget,
  },
  {
    id: 'libraries',
    title: () => t('widget.libraries.title'),
    description: () => t('widget.libraries.description'),
    icon: 'book-open-line',
    Component: LibrariesWidget,
  },
  {
    id: 'bus',
    title: () => t('widget.bus.title'),
    description: () => t('widget.bus.description'),
    icon: 'bus-line',
    Component: BusWidget,
  },
  {
    id: 'rooms',
    title: () => t('widget.rooms.title'),
    description: () => t('widget.rooms.description'),
    icon: 'star-line',
    Component: RoomsWidget,
  },
  {
    id: 'exams',
    title: () => t('widget.exams.title'),
    description: () => t('widget.exams.description'),
    icon: 'file-edit-line',
    Component: ExamsWidget,
  },
];

/** Shown on first launch (the others can be added from the home screen). */
export const DEFAULT_WIDGETS = ['today', 'bus'];

export const widgetById = (id: string) => WIDGETS.find((w) => w.id === id);
