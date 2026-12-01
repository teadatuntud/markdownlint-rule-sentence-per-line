---
title: Front matter shifts the line numbers of everything below it
---

# Input for the fixer

`test/fix.test.mjs` fixes this file and compares the result with `containers.fixed.md`.
Each case below needs a prefix or a guard to come out right.

## Containers

A paragraph after front matter.
The fixer adds the front matter's lines to every line number.

- A list item.
  Its second sentence moves to a new line under the item text.
- A list item that wraps in the middle of a sentence.

12. An ordered item.
    Its new line lines up with the item text.

> A quote.
> Its new line keeps the quote marker.
> A quote that wraps in the middle of a sentence.

> A lazy quote line that wraps in the middle of a sentence.

- > A quote in a list item.
  > Its new line keeps both prefixes.

1. A list item.

   A second paragraph in the item.
   Its new line keeps the indent.

## Breaks that stay

This line ends in a backslash hard break,\
so it is not joined to the next line.

This line ends in two trailing spaces, which is a hard break,  
so the fixer does not join it, and the rule still reports it.

## Splits that would start a block

Use a hash sign. # Marks a heading if the line broke before it.

Close the tag. <b>Bold</b> text could start an HTML block.

Read the quote. > Then a marker would start a blockquote.

## A split that the parse check rejects

The guard misses a maths fence, so only the parse check finds the next case, and its whole paragraph stays as it was.

Write the sum. Add the parts. $$ Then a maths block would start on the new line.
