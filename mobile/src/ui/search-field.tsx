import { SymbolView } from 'expo-symbols';
import type { ComponentRef, Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { Input } from './input';
import { useTheme } from './theme';

/**
 * A search field (HIG Search fields: an editable text field with a Search icon, Clear button and
 * placeholder), on Input. The magnifying glass leads and says what the field is for, the Clear
 * button trails (HIG Text fields, iOS), and the Return key reads Search (HIG Virtual keyboards).
 * It searches only when that key is tapped, never while typing: `onSubmit` gets the trimmed text
 * and is not called for an empty field, whose Search key is inactive. While `busy`, an activity
 * indicator takes the magnifying glass's place, so nothing in the field moves.
 */
export function SearchField({
  value,
  onChangeText,
  onSubmit,
  onClear,
  busy = false,
  placeholder,
  ref,
  ...props
}: Omit<TextInputProps, 'value' | 'onChangeText' | 'onSubmitEditing' | 'placeholder' | 'style'> & {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit: (text: string) => void;
  onClear: () => void;
  busy?: boolean;
  placeholder: string;
  ref?: Ref<ComponentRef<typeof TextInput>>;
}) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <Input
        accessibilityLabel={placeholder}
        {...props}
        ref={ref}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        returnKeyType="search"
        enablesReturnKeyAutomatically
        autoCorrect={false}
        spellCheck={false}
        autoCapitalize="none"
        clearButtonMode="never"
        onSubmitEditing={() => {
          const text = value.trim();
          if (text !== '') onSubmit(text);
        }}
        style={styles.input}
      />
      <View style={styles.leading} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {busy ? (
          <ActivityIndicator size="small" color={theme.mutedForeground} />
        ) : (
          <SymbolView name="magnifyingglass" size={17} weight="medium" type="monochrome" tintColor={theme.mutedForeground} />
        )}
      </View>
      {value !== '' ? (
        <Pressable style={styles.clear} onPress={onClear} accessibilityRole="button" accessibilityLabel="Clear text">
          <SymbolView name="xmark.circle.fill" size={17} type="monochrome" tintColor={theme.ring} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { justifyContent: 'center' },
  // Room for the glass on the leading side and the 44pt Clear button on the trailing side.
  input: { paddingStart: 40, paddingEnd: 44 },
  leading: { position: 'absolute', start: 0, top: 0, bottom: 0, width: 40, alignItems: 'center', justifyContent: 'center' },
  clear: { position: 'absolute', end: 0, top: 0, bottom: 0, width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
