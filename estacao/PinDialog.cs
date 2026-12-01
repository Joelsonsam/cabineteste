using System;
using System.Drawing;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

namespace Cabine.Estacao
{
    public sealed class PinDialog : Form
    {
        readonly TextBox box = new TextBox();
        readonly Label error = new Label();

        public string Pin => box.Text;

        PinDialog(string title, string message)
        {
            Text = title;
            Font = new Font("Segoe UI", 10f);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            StartPosition = FormStartPosition.CenterParent;
            MaximizeBox = false;
            MinimizeBox = false;
            ShowInTaskbar = false;
            BackColor = Color.White;
            ClientSize = new Size(360, 210);

            var msg = new Label { Text = message, AutoSize = false, Location = new Point(24, 20), Size = new Size(312, 44) };
            box.UseSystemPasswordChar = true;
            box.MaxLength = 8;
            box.Font = new Font("Consolas", 22f, FontStyle.Bold);
            box.TextAlign = HorizontalAlignment.Center;
            box.Location = new Point(24, 68);
            box.Width = 312;
            box.KeyPress += (s, e) => { if (!char.IsDigit(e.KeyChar) && !char.IsControl(e.KeyChar)) e.Handled = true; };
            error.ForeColor = Color.FromArgb(200, 50, 40);
            error.AutoSize = true;
            error.Location = new Point(24, 118);

            var ok = new Button { Text = "Confirmar", DialogResult = DialogResult.OK, Size = new Size(140, 36), Location = new Point(196, 150), FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(70, 40, 130), ForeColor = Color.White };
            ok.FlatAppearance.BorderSize = 0;
            var cancel = new Button { Text = "Cancelar", DialogResult = DialogResult.Cancel, Size = new Size(120, 36), Location = new Point(68, 150), FlatStyle = FlatStyle.Flat };
            AcceptButton = ok;
            CancelButton = cancel;
            Controls.AddRange(new Control[] { msg, box, error, ok, cancel });
        }

        public static string Ask(IWin32Window owner, string title, string message, Func<string, string> validate = null)
        {
            using (var d = new PinDialog(title, message))
            {
                while (true)
                {
                    if (d.ShowDialog(owner) != DialogResult.OK) return null;
                    string problem = validate?.Invoke(d.Pin);
                    if (problem == null) return d.Pin;
                    d.error.Text = problem;
                    d.box.Clear();
                    d.box.Focus();
                }
            }
        }

        public static string Hash(string pin)
        {
            using (var sha = SHA256.Create())
            {
                var bytes = sha.ComputeHash(Encoding.UTF8.GetBytes("cabine-mude:" + pin));
                var sb = new StringBuilder();
                foreach (var b in bytes) sb.Append(b.ToString("x2"));
                return sb.ToString();
            }
        }
    }
}
