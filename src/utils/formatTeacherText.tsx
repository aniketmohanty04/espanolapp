import React from 'react';

export function formatTeacherText(content: string): React.ReactNode {
  if (!content) return null;

  // 1. Normalize inline bullets and section markers onto their own lines
  const normalized = content
    // Convert inline bullets (preceded by anything other than newline) to newlines with bullet
    .replace(/([^\n])\s*[•●▪\u2022\u25cf\u25aa\u2023\u2043\u2219]\s*/g, '$1\n• ')
    // Convert numbered lists like " 1. ", " 2. " onto newlines
    .replace(/([^\n])\s+(\d+\.\s+)/g, '$1\n$2')
    // Split section markers onto their own line
    .replace(/([^\n])\s*(Rule:|Regla:|Note:|Nota:|Grammar Rule:|Example:|Ejemplo:)/gi, '$1\n\n$2');

  const lines = normalized.split('\n');

  return lines.map((line, lineIdx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return <div key={lineIdx} className="h-1.5" />;
    }

    const isDefinitionBullet = /^\*\*[^*]+\*\*\s*(\(|-|:)/.test(trimmed);
    const isIndentedItem = /^\s{2,}\*\*/.test(line);
    const isBullet = trimmed.startsWith('•') || trimmed.startsWith('- ') || trimmed.startsWith('* ') || isDefinitionBullet || isIndentedItem;
    const isNumbered = /^\d+\.\s+/.test(trimmed);
    const isHeading = /^#{1,4}\s+/.test(trimmed);

    // Strip leading bullet symbol or heading for custom stylish rendering
    const displayText = (trimmed.startsWith('•') || trimmed.startsWith('- ') || trimmed.startsWith('* '))
      ? trimmed.replace(/^[•\-*]\s*/, '')
      : isNumbered
      ? trimmed.replace(/^\d+\.\s*/, '')
      : isHeading
      ? trimmed.replace(/^#{1,4}\s+/, '')
      : trimmed;

    const parts: React.ReactNode[] = [];
    const tokenRegex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = tokenRegex.exec(displayText)) !== null) {
      if (match.index > lastIndex) {
        parts.push(displayText.substring(lastIndex, match.index));
      }
      const token = match[0];
      if (token.startsWith('**') && token.endsWith('**')) {
        parts.push(
          <strong key={`${lineIdx}-${match.index}`} className="font-bold text-[#1F1610]">
            {token.slice(2, -2)}
          </strong>
        );
      } else if (token.startsWith('*') && token.endsWith('*')) {
        parts.push(
          <em key={`${lineIdx}-${match.index}`} className="italic text-[#4A3B32]">
            {token.slice(1, -1)}
          </em>
        );
      } else if (token.startsWith('`') && token.endsWith('`')) {
        parts.push(
          <code key={`${lineIdx}-${match.index}`} className="px-1.5 py-0.5 rounded bg-orange-100/70 text-[#C2410C] font-mono text-xs font-semibold">
            {token.slice(1, -1)}
          </code>
        );
      }
      lastIndex = tokenRegex.lastIndex;
    }

    if (lastIndex < displayText.length) {
      parts.push(displayText.substring(lastIndex));
    }

    const contentNodes = parts.length > 0 ? parts : displayText;

    if (isHeading) {
      return (
        <h4 key={lineIdx} className="font-extrabold text-xs sm:text-sm text-[#8B2500] mt-2 mb-1 uppercase tracking-wide">
          {contentNodes}
        </h4>
      );
    }

    if (isBullet) {
      return (
        <div key={lineIdx} className="flex items-start space-x-2 py-0.5 pl-1.5">
          <span className="text-[#E05615] font-black text-sm leading-tight select-none shrink-0">•</span>
          <div className="flex-1 leading-snug text-[#24140E]">{contentNodes}</div>
        </div>
      );
    }

    if (isNumbered) {
      const numMatch = trimmed.match(/^(\d+\.)\s*/);
      const numberPrefix = numMatch ? numMatch[1] : '1.';
      return (
        <div key={lineIdx} className="flex items-start space-x-2 py-0.5 pl-1.5">
          <span className="text-[#C2410C] font-black text-xs leading-tight select-none shrink-0">{numberPrefix}</span>
          <div className="flex-1 leading-snug text-[#24140E]">{contentNodes}</div>
        </div>
      );
    }

    // Check if section header
    const isHeader = /^(Rule:|Regla:|Note:|Nota:|Grammar Rule:|Example:|Ejemplo:)/i.test(trimmed);

    return (
      <p
        key={lineIdx}
        className={`leading-relaxed py-0.5 ${isHeader ? 'font-bold text-[#8B2500] mt-1.5' : 'text-[#24140E]'}`}
      >
        {contentNodes}
      </p>
    );
  });
}
