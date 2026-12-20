---
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

fix(fields): a one-image field's re-pick button says "Replace image", not "Add more images"

Clause-②: yes
Metadata-protocol: none

Once an image was chosen, the image upload button read 「添加更多图片」 / "Add more images" even on a field that holds one image (a record image field or an action parameter of type `image` without `multiple`), where a new pick replaces the image. With `multiple` off the button now reads 「更换图片」 / "Replace image"; with `multiple` on it still reads "Add more images". New key `fields.image.replace` in every language pack. Nothing an author can write changes.
