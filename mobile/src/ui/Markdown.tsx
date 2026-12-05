// A small Markdown renderer for the assistant's answers: paragraphs, bullet and numbered lists, headings,
// **bold** and `code`. (The answers are short; a full Markdown engine is not worth a dependency.)
import { Fragment } from 'react'
import { View } from 'react-native'
import { Text } from './Text'

function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean)
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('**') && p.endsWith('**') ? (
          <Text key={i} weight="semibold">
            {p.slice(2, -2)}
          </Text>
        ) : p.startsWith('`') && p.endsWith('`') ? (
          <Text key={i} type="code">
            {p.slice(1, -1)}
          </Text>
        ) : (
          <Fragment key={i}>{p.replace(/(^|\s)\*([^*\s][^*]*)\*/g, '$1$2')}</Fragment>
        ),
      )}
    </>
  )
}

export function Markdown({ children }: { children: string }) {
  const lines = children.replace(/\r\n/g, '\n').split('\n')
  return (
    <View style={{ gap: 6 }}>
      {lines.map((raw, i) => {
        const line = raw.trimEnd()
        if (!line.trim()) return null
        const bullet = /^\s*[-*•]\s+(.*)$/.exec(line)
        const numbered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
        const heading = /^\s*#{1,6}\s+(.*)$/.exec(line)
        if (bullet || numbered) {
          return (
            <View key={i} style={{ flexDirection: 'row', gap: 8, paddingLeft: 4 }}>
              <Text color="secondary" hasTabularNumbers>
                {bullet ? '•' : `${numbered![1]}.`}
              </Text>
              <Text style={{ flex: 1 }}>
                <Inline text={bullet ? bullet[1] : numbered![2]} />
              </Text>
            </View>
          )
        }
        if (heading) {
          return (
            <Text key={i} weight="semibold">
              <Inline text={heading[1]} />
            </Text>
          )
        }
        return (
          <Text key={i}>
            <Inline text={line} />
          </Text>
        )
      })}
    </View>
  )
}
