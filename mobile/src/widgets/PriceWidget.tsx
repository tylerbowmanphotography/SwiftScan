/**
 * Home Screen and Lock Screen widget.
 *
 * This file is compiled into the widget extension (see app.json → expo-widgets → initialLayout).
 * The widget runtime only runs this function: keep every value it uses inside the function, and do
 * not import app modules. The app pushes props through the App Group with syncPriceWidget.
 *
 * Taps open swiftscan://scan (Expo Router's scanner). The medium size also has a Search link.
 */
import { AccessoryWidgetBackground, HStack, Image, Link, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  background,
  containerBackground,
  font,
  foregroundStyle,
  frame,
  layoutPriority,
  lineLimit,
  minimumScaleFactor,
  padding,
  shapes,
  widgetURL,
} from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';
import type { ReactElement } from 'react';
import type { PriceWidgetProps } from '../lib/widgetSnapshot';

function PriceWidgetView(props: PriceWidgetProps, environment: WidgetEnvironment) {
  'widget';
  // Literals live in this function. The widget bundle evals only this function, so module-level constants are not in scope.
  const scanUrl = 'swiftscan://scan';
  const searchUrl = 'swiftscan://search';
  const family = environment.widgetFamily;
  const dark = environment.colorScheme !== 'light';
  const tinted =
    environment.widgetRenderingMode === 'vibrant' ||
    environment.widgetRenderingMode === 'accented' ||
    environment.isLuminanceReduced === true;
  const name = (props.productName || '').trim();
  const price = (props.fairPrice || '').trim();
  const scans = (props.scansLeft || '').trim();
  const title = name || 'Scan a price';
  const priceText = price || (name ? '—' : '');
  const ink = tinted ? { type: 'hierarchical' as const, style: 'primary' as const } : dark ? '#f8fafc' : '#1c1020';
  const pink = tinted ? { type: 'hierarchical' as const, style: 'primary' as const } : dark ? '#f472b6' : '#db2777';
  const muted = tinted ? { type: 'hierarchical' as const, style: 'secondary' as const } : dark ? '#94a3b8' : '#9d174d';
  const canvas = tinted
    ? '#00000000'
    : {
        type: 'linearGradient' as const,
        colors: dark ? ['#3b1230', '#070b19'] : ['#ffe4f1', '#fff7fb'],
        startPoint: { x: 0, y: 0 },
        endPoint: { x: 1, y: 1 },
      };

  if (family === 'accessoryInline') {
    const line = name && price ? `${name} · ${price}` : title;
    return <Text modifiers={[widgetURL(scanUrl), lineLimit(1)]}>{line}</Text>;
  }

  const shell = (child: ReactElement, space: number) => (
    <ZStack
      modifiers={[
        containerBackground(canvas, 'widget'),
        widgetURL(scanUrl),
        padding({ all: space }),
      ]}
    >
      {tinted ? <AccessoryWidgetBackground /> : null}
      {child}
    </ZStack>
  );

  if (family === 'accessoryCircular') {
    return shell(
      priceText ? (
        <Text
          modifiers={[
            font({ size: 15, weight: 'bold', design: 'rounded' }),
            foregroundStyle(pink),
            lineLimit(1),
            minimumScaleFactor(0.45),
          ]}
        >
          {priceText}
        </Text>
      ) : (
        <Image systemName="barcode.viewfinder" size={26} color={tinted ? undefined : dark ? '#f472b6' : '#db2777'} />
      ),
      2,
    );
  }

  const details = (compact: boolean) => (
    <VStack alignment="leading" spacing={compact ? 1 : 2}>
      {compact ? null : (
        <Text modifiers={[font({ size: 12, weight: 'bold' }), foregroundStyle(pink), lineLimit(1)]}>SwiftScan</Text>
      )}
      <Text
        modifiers={[
          font({ size: compact ? 14 : 16, weight: 'semibold' }),
          foregroundStyle(ink),
          lineLimit(compact ? 1 : 2),
          minimumScaleFactor(0.8),
        ]}
      >
        {title}
      </Text>
      {priceText ? (
        <VStack alignment="leading" spacing={0}>
          {compact ? null : (
            <Text modifiers={[font({ size: 11, weight: 'medium' }), foregroundStyle(muted), lineLimit(1)]}>Fair price</Text>
          )}
          <Text
            modifiers={[
              font({ size: compact ? 18 : 28, weight: 'bold', design: 'rounded' }),
              foregroundStyle(pink),
              lineLimit(1),
              minimumScaleFactor(0.6),
            ]}
          >
            {priceText}
          </Text>
        </VStack>
      ) : null}
      {scans ? (
        <Text modifiers={[font({ size: compact ? 11 : 13, weight: 'medium' }), foregroundStyle(muted), lineLimit(1)]}>
          {scans}
        </Text>
      ) : null}
    </VStack>
  );

  if (family === 'accessoryRectangular') {
    return shell(details(true), 2);
  }

  if (family === 'systemMedium') {
    const button = (label: string, url: string, filled: boolean) => (
      <Link destination={url}>
        <HStack
          alignment="center"
          spacing={6}
          modifiers={[
            padding({ horizontal: 14, vertical: 8 }),
            frame({ minWidth: 104 }),
            background(filled ? '#ec4899' : dark ? '#3b1230' : '#fce7f3', shapes.capsule()),
          ]}
        >
          <Image
            systemName={filled ? 'barcode.viewfinder' : 'magnifyingglass'}
            size={14}
            color={filled ? '#ffffff' : dark ? '#f9a8d4' : '#be185d'}
          />
          <Text
            modifiers={[
              font({ size: 15, weight: 'bold' }),
              foregroundStyle(filled ? '#ffffff' : dark ? '#f9a8d4' : '#be185d'),
            ]}
          >
            {label}
          </Text>
        </HStack>
      </Link>
    );
    return shell(
      <HStack alignment="center" spacing={12}>
        {details(false)}
        <Spacer />
        <VStack alignment="trailing" spacing={8} modifiers={[layoutPriority(1)]}>
          {button('Scan', scanUrl, true)}
          {button('Search', searchUrl, false)}
        </VStack>
      </HStack>,
      14,
    );
  }

  return shell(
    <VStack alignment="leading" spacing={4}>
      {details(false)}
      <Spacer />
    </VStack>,
    14,
  );
}

export default createWidget<PriceWidgetProps>('PriceWidget', PriceWidgetView, {
  productName: '',
  fairPrice: '',
  scansLeft: '',
});
