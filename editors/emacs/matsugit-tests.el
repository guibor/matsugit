;;; matsugit-tests.el --- Standalone package contracts -*- lexical-binding: t; -*-

(require 'ert)
(require 'cl-lib)
(require 'matsugit)
(require 'matsugit-authoring)
(require 'matsugit-browser)
(require 'matsugit-tables)

(ert-deftest matsugit-slash-and-picker-use-the-same-templates ()
  (dolist (name '("reveal-points" "compare-rows" "status-matrix" "evidence"
                  "evidence-right" "exhibit" "exhibit-sequence" "assertion"
                  "collapsible" "export-end"))
    (should (member name matsugit--recipes))
    (let (requested)
      (cl-letf (((symbol-function 'matsugit-insert-template)
                 (lambda (recipe) (setq requested recipe))))
        (matsugit--run-slash name))
      (should (equal name requested)))))

(ert-deftest matsugit-update-indicator-preserves-unsaved-buffer ()
  (let ((source (make-temp-file "matsugit-shared-" nil ".md"))
        (program (make-temp-file "matsugit-update-test-")))
    (unwind-protect
        (progn
          (with-temp-file program
            (insert "#!/bin/sh\n[ \"$1\" = document-update ] && echo incoming\n"))
          (set-file-modes program #o700)
          (with-temp-buffer
            (setq buffer-file-name source)
            (insert "unsaved typing")
            (let ((matsugit-program program))
              (matsugit-authoring-mode 1)
              (let ((until (+ 3 (float-time))))
                (while (and (not matsugit--incoming) (< (float-time) until))
                  (accept-process-output nil 0.05)))
              (should matsugit--incoming)
              (should (eq (key-binding (kbd "C-c m u")) #'matsugit-sync-from-git))
              (should (equal (buffer-string) "unsaved typing"))
              (should (buffer-modified-p))
              (matsugit-authoring-mode -1)
              (should-not matsugit--incoming))))
      (delete-file source) (delete-file program))))

(ert-deftest matsugit-publish-opens-only-confirmed-result ()
  (let (opened)
    (cl-letf (((symbol-function 'browse-url) (lambda (url &rest _) (push url opened))))
      (with-temp-buffer
        (insert "Matsugit document: https://ignored.invalid/\n")
        (matsugit--publish-finished (current-buffer) "finished\n")
        (should-not opened)
        (insert "Git publication complete. Site deployment not verified.\n"
                "Matsugit source: https://git.invalid/doc.md\n")
        (matsugit--publish-finished (current-buffer) "exited abnormally with code 1\n")
        (should-not opened)
        (matsugit--publish-finished (current-buffer) "finished\n")
        (should (equal (pop opened) "https://git.invalid/doc.md"))
        (insert "Git publication complete. Site deployment not verified.\n"
                "Matsugit document: http://pages.invalid/doc.html\n"
                "Matsugit slides: http://pages.invalid/doc-slides.html\n")
        (matsugit--publish-finished (current-buffer) "finished\n")
        (should (equal opened '("http://pages.invalid/doc.html")))))))

(ert-deftest matsugit-export-forwards-document-view-without-publishing ()
  (let (command)
    (cl-letf (((symbol-function 'matsugit--source) (lambda () "/tmp/source.md"))
              ((symbol-function 'matsugit--run) (lambda (args) (setq command args))))
      (matsugit-export "pdf" "/tmp/document.pdf" nil "document")
      (should (equal command '("export" "/tmp/source.md" "--format" "pdf" "--view" "document" "--output" "/tmp/document.pdf")))
      (matsugit-export "html" nil t)
      (should (equal command '("export" "/tmp/source.md" "--format" "html" "--view" "slides" "--sync-folder"))))))

(ert-deftest matsugit-export-interactive-prompts-for-document-or-slides ()
  (let ((answers '("pdf" "document")) command)
    (with-temp-buffer
      (setq buffer-file-name "/tmp/source.md")
      (cl-letf (((symbol-function 'completing-read) (lambda (&rest _) (pop answers)))
                ((symbol-function 'read-file-name) (lambda (&rest _) "/tmp/document.pdf"))
                ((symbol-function 'matsugit--source) (lambda () buffer-file-name))
                ((symbol-function 'matsugit--run) (lambda (args) (setq command args))))
        (call-interactively #'matsugit-export)
        (should (equal (cadr (member "--view" command)) "document"))
        (should-not answers)))))

(ert-deftest matsugit-package-load-is-opt-in-and-independent ()
  (should-not (featurep 'spacemacs))
  (should-not (fboundp 'mdf/matsugit-preview-slides))
  (should (equal matsugit-program "matsugit"))
  (should-not matsugit-theme-directories)
  (should-not matsugit-table-ssh-host)
  (dolist (hook '(org-mode-hook markdown-mode-hook gfm-mode-hook))
    (should-not (memq #'matsugit--enable-authoring (and (boundp hook) (symbol-value hook)))))
  (with-temp-buffer
    (should-not matsugit-mode)
    (should-not (key-binding (kbd "C-c m b")))))

(ert-deftest matsugit-package-mode-only-changes-local-completion ()
  (with-temp-buffer
    (setq buffer-file-name "/tmp/example.md")
    (insert "Draft\n")
    (let ((before (buffer-string)))
      (matsugit-mode 1)
      (should (eq (key-binding (kbd "C-c m b")) #'matsugit-open-browser))
      (should (memq #'matsugit-completion-at-point completion-at-point-functions))
      (with-temp-buffer (should-not matsugit-mode))
      (matsugit-mode -1)
      (should-not (memq #'matsugit-completion-at-point completion-at-point-functions))
      (should (equal before (buffer-string))))))

(ert-deftest matsugit-package-mode-refuses-wrong-buffer ()
  (with-temp-buffer
    (should-error (matsugit-mode 1) :type 'user-error)
    (should-not matsugit-mode)
    (should-not (memq #'matsugit-completion-at-point completion-at-point-functions))))

(ert-deftest matsugit-package-native-markdown-and-org-authoring ()
  (dolist (extension '("md" "org"))
    (with-temp-buffer
      (setq buffer-file-name (concat "/tmp/example." extension))
      (matsugit-mode 1)
      (matsugit-insert-slide "A clear claim")
      (should (string-prefix-p (if (equal extension "org") "** A clear claim" "## A clear claim") (buffer-string)))
      (goto-char (point-max))
      (matsugit-insert-notes)
      (should (string-match-p (if (equal extension "org") "#\\+begin_notes" "::: notes") (buffer-string))))))

(ert-deftest matsugit-package-new-deck-and-recipe-are-distinct ()
  (with-temp-buffer
    (setq buffer-file-name "/tmp/example.md")
    (matsugit-new-deck "New deck")
    (should (string-prefix-p "---\ntitle:" (buffer-string)))
    (let ((before (buffer-string)))
      (should-error (matsugit-new-deck "Again") :type 'user-error)
      (should (equal before (buffer-string))))
    (goto-char (point-max))
    (let (command)
      (cl-letf (((symbol-function 'call-process)
                 (lambda (&rest args) (setq command args) (insert "## A quote\n") 0)))
        (matsugit-insert-template "quotation"))
      (should (equal (nthcdr 4 command) '("template" "quotation" "--fragment" "--format" "markdown")))
      (should (string-suffix-p "## A quote\n" (buffer-string))))))

(ert-deftest matsugit-package-slash-ignores-literal-content ()
  (dolist (text '("```\n/slide" "---\ntitle: Draft\n/slide" "<!--\n/slide"))
    (with-temp-buffer
      (setq buffer-file-name "/tmp/example.md")
      (insert text)
      (should-not (matsugit-completion-at-point))))
  (with-temp-buffer
    (setq buffer-file-name "/tmp/example.md")
    (insert "/sl")
    (should (member "/slide" (nth 2 (matsugit-completion-at-point))))))

(ert-deftest matsugit-package-preview-delegates-to-cli-without-publishing ()
  (dolist (extension '("org" "md"))
    (let (arguments output)
      (cl-letf (((symbol-function 'matsugit--source) (lambda () (concat "/tmp/example." extension)))
                ((symbol-function 'make-temp-file) (lambda (&rest _) "/tmp/preview"))
                ((symbol-function 'matsugit--run) (lambda (args target) (setq arguments args output target))))
        (matsugit-preview-slides)
        (should (equal (last arguments 2) '("--only" "slides")))
        (should (equal output "/tmp/preview/slides.html"))
        (matsugit-preview-document)
        (should (equal arguments (list "render" (concat "/tmp/example." extension) "--output" "/tmp/preview" "--only" "document")))
        (should (equal output "/tmp/preview/index.html"))))))

(ert-deftest matsugit-package-publish-needs-confirmation ()
  (cl-letf (((symbol-function 'matsugit--source) (lambda () "/tmp/example.md"))
            ((symbol-function 'yes-or-no-p) (lambda (&rest _) nil))
            ((symbol-function 'matsugit--run) (lambda (&rest _) (ert-fail "Published without confirmation"))))
    (matsugit-publish nil)))

(ert-deftest matsugit-package-browser-refuses-remote-and-nonlocal-results ()
  (with-temp-buffer
    (setq buffer-file-name "/ssh:example:/srv/deck.md")
    (cl-letf (((symbol-function 'matsugit--source) (lambda () (ert-fail "Saved remote source"))))
      (should-error (matsugit-open-browser) :type 'user-error)))
  (should (equal (matsugit--browser-address "{\"url\":\"http://127.0.0.1:1234/token/\"}") "http://127.0.0.1:1234/token/"))
  (should-error (matsugit--browser-address "{\"url\":\"https://example.com/\"}")))

(ert-deftest matsugit-package-tables-preserve-concurrent-edits ()
  (with-temp-buffer
    (insert "| Name | Value |\n| --- | --- |\n| A | 1 |\n")
    (let ((before (buffer-string)) (start (copy-marker (point-min))) (end (copy-marker (point-max))))
      (goto-char (point-min))
      (insert "Changed")
      (let ((changed (buffer-string)))
        (should-error (matsugit-table--apply (current-buffer) start end before "Replacement") :type 'user-error)
        (should (equal changed (buffer-string)))))))

(ert-deftest matsugit-package-themes-are-explicit ()
  (let ((root (make-temp-file "matsugit-themes-" t)))
    (unwind-protect
        (progn
          (make-directory (expand-file-name "example" root))
          (with-temp-file (expand-file-name "example/theme.json" root) (insert "{}"))
          (let ((matsugit-theme-directories (list root root)))
            (should (equal (matsugit--themes) '("default" "example")))))
      (delete-directory root t))))

(ert-deftest matsugit-snapshot-review-only-accepts-remaining-passages ()
  (let ((answers '(?m ?a)))
    (cl-letf (((symbol-function 'read-char-choice) (lambda (&rest _) (pop answers))))
      (should (equal (matsugit--copy-choices
                      '(((text . "Start\n"))
                        ((base . "Old") (local . "Mine\n") (incoming . "Other\n"))
                        ((base . "Old") (local . "Two") (incoming . "Their two\n"))
                        ((base . "Old") (local . "Three") (incoming . "Their three\n"))))
                     "Start\nMine\nTheir two\nTheir three\n")))))

(ert-deftest matsugit-snapshot-sync-no-personal-repo-or-unrelated-save ()
  (with-temp-buffer
    (setq buffer-file-name "/tmp/matsugit-example.md")
    (insert "Unsaved")
    (let (called)
      (cl-letf (((symbol-function 'matsugit--binding) (lambda (_) t))
                ((symbol-function 'matsugit--copy-request) (lambda (_ args _callback) (setq called args)))
                ((symbol-function 'matsugit--sync-checkout) (lambda (_) (ert-fail "Unexpected pull"))))
        (should-error (matsugit-sync-from-git nil) :type 'user-error)
        (should-not called)
        (matsugit-sync-from-git t)
        (should (equal called '("--check")))
        (should (buffer-modified-p))))))

(ert-deftest matsugit-views-are-offered-only-from-the-preamble ()
  (with-temp-buffer
    (let ((matsugit-target-repo nil) (matsugit-theme nil) args)
      (insert "## Example\n\nmatsugit-views:\n  fake: [bad]\n")
      (should-not (matsugit--read-audience))
      (goto-char (point-min))
      (insert "---\nmatsugit-views:\n  leads: [main]\n  external: [decision]\ntoc: true\n---\n")
      (cl-letf (((symbol-function 'completing-read)
                 (lambda (_prompt offered &rest _)
                   (should (equal offered '("leads" "external"))) "leads"))
                ((symbol-function 'matsugit--source) (lambda () "/tmp/report.md"))
                ((symbol-function 'make-temp-file) (lambda (&rest _) "/tmp/preview"))
                ((symbol-function 'matsugit--run) (lambda (a _) (setq args a))))
        (let ((current-prefix-arg '(4))) (call-interactively #'matsugit-preview-document))
        (should (equal (member "--audience" args) '("--audience" "leads")))
        (matsugit-preview-slides)
        (should-not (member "--audience" args))))))

(ert-deftest matsugit-view-export-is-explicit ()
  (let (command)
    (cl-letf (((symbol-function 'matsugit--run) (lambda (args) (setq command args)))
              ((symbol-function 'matsugit--source) (lambda () "/tmp/news.md")))
      (matsugit-export "pdf" "/tmp/summary.pdf" nil "document" "leads")
      (should (equal (member "--audience" command) '("--audience" "leads"))))))

(ert-deftest matsugit-live-check-does-not-save-an-open-draft ()
  (with-temp-buffer
    (setq buffer-file-name (expand-file-name "My note.md" temporary-file-directory))
    (insert "Unsaved text")
    (cl-letf (((symbol-function 'matsugit--run) #'identity)
              ((symbol-function 'save-buffer) (lambda () (ert-fail "Unexpected save"))))
      (should (equal (matsugit-check-live) (list "check-live" buffer-file-name)))
      (should (buffer-modified-p)))))

;;; matsugit-tests.el ends here
